import { assert } from "chai";
import { MapExploration } from "../src/modules/mapExploration";
import { PaperMapSession } from "../src/modules/paperMapSession";
import { RelationshipService } from "../src/modules/relationshipService";
import { OpenAlexRelationshipReader } from "../src/modules/openAlexRelationships";
import { projectCitationGraph } from "../src/modules/citationGraph";
import type { GraphProjection } from "../src/modules/citationGraph";
import {
  mapDrawingOverview,
  mapExplorationDrawingKey,
} from "../src/modules/mapPane";

describe("Map multi-hop exploration", function () {
  it("expires a recent-year drawing at the calendar rollover", function () {
    const choice = { level: 2 as const, year: 3 as const, cores: ["W2"] };
    assert.notEqual(
      mapExplorationDrawingKey(choice, 2026),
      mapExplorationDrawingKey(choice, 2027),
    );
    assert.equal(
      mapExplorationDrawingKey({ ...choice, year: "all" }, 2026),
      mapExplorationDrawingKey({ ...choice, year: "all" }, 2027),
    );
  });

  it("finishes a promoted citing read and reports its real page count", async function () {
    this.timeout(20000);
    const citing = Array.from({ length: 120 }, (_, index) => `W${index + 3}`);
    const work = (id: string) => ({
      id,
      title: id,
      referenced_works: [],
    });
    let releaseSecondPage!: () => void;
    let secondPageStarted!: () => void;
    const secondPageGate = new Promise<void>((resolve) => {
      releaseSecondPage = resolve;
    });
    const secondPage = new Promise<void>((resolve) => {
      secondPageStarted = resolve;
    });
    let branchPages = 0;
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async (query) => {
        if (query.kind === "work") return work(query.target.value);
        if (query.kind === "batch") return { results: query.ids.map(work) };
        if (query.id === "W1")
          return {
            results: [work("W2")],
            meta: { count: 1, next_cursor: null },
          };
        branchPages++;
        if (query.cursor === "*")
          return {
            results: citing.slice(0, 100).map(work),
            meta: { count: 120, next_cursor: "second" },
          };
        secondPageStarted();
        await secondPageGate;
        return {
          results: citing.slice(100).map(work),
          meta: { count: 120, next_cursor: null },
        };
      }),
    );
    const session = new PaperMapSession(
      service,
      { kind: "id", value: "W1" },
      "citing",
    );
    const exploration = new MapExploration(
      session,
      () => undefined,
      () => undefined,
    );
    try {
      await session.load();
      await exploration.start();
      assert.isTrue(exploration.promote("W2"));
      await secondPage;
      assert.equal(session.state.phase, "loading");
      assert.deepEqual(session.state.readProgress, {
        stage: "neighborhood",
        completed: 100,
        total: 120,
      });
      assert.equal(exploration.progress(session.state).pending, 1);
      releaseSecondPage();
      await exploration.start();
      assert.equal(session.state.phase, "ready");
      assert.isUndefined(session.state.readProgress);
      assert.equal(exploration.progress(session.state).pending, 0);
      assert.equal(branchPages, 2, "the promoted source is not read again");
    } finally {
      releaseSecondPage();
      exploration.pause();
      session.dispose();
      await service.dispose();
    }
  });

  it("never offers the First Core a second role, also when a core cites it back", async function () {
    const references: Record<string, string[]> = {
      W1: ["W2"],
      W2: ["W1", "W3"],
    };
    const work = (id: string) => ({
      id,
      title: id,
      referenced_works: references[id] ?? [],
    });
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async (query) =>
        query.kind === "work"
          ? work(query.target.value)
          : {
              results: query.kind === "batch" ? query.ids.map(work) : [],
              meta: { count: 0, next_cursor: null },
            },
      ),
    );
    const session = new PaperMapSession(
      service,
      { kind: "id", value: "W1" },
      "references",
    );
    const exploration = new MapExploration(
      session,
      () => undefined,
      () => undefined,
    );
    try {
      await session.load();
      assert.isFalse(exploration.canPromote("W1"));
      assert.isTrue(exploration.promote("W2"));
      await exploration.start();
      assert.isTrue(
        exploration.canPromote("W3"),
        "the works around W2 are read",
      );
      assert.isFalse(exploration.canPromote("W1"));
      assert.isFalse(exploration.promote("W1"));
      assert.deepEqual([...exploration.cores], ["W2"]);
    } finally {
      exploration.pause();
      session.dispose();
      await service.dispose();
    }
  });

  it("keeps the root and selected work in a bounded, explicitly limited drawing", function () {
    const nodes = Array.from({ length: 205 }, (_, index) => ({
      id: `W${index + 1}`,
      depth: index ? 1 : 0,
      metadata: null,
    }));
    const projection: GraphProjection = {
      nodes,
      edges: [],
      contextRoot: null,
      scopeCount: nodes.length,
    };
    const overview = mapDrawingOverview(projection, projection, ["W1", "W205"]);
    assert.isTrue(overview.limited);
    assert.lengthOf(overview.scope.nodes, 200);
    assert.includeMembers(
      overview.scope.nodes.map((node) => node.id),
      ["W1", "W205"],
    );
    assert.equal(projection.nodes.length, 205, "accepted graph remains intact");
  });

  it("samples loaded years and expansion branches without source-order bias", function () {
    const root = { id: "W1", depth: 0, metadata: null };
    const branch = (prefix: string, year: number) =>
      Array.from({ length: 200 }, (_, index) => ({
        id: `${prefix}${String(index).padStart(3, "0")}`,
        depth: 2,
        metadata: {
          id: `${prefix}${index}`,
          title: null,
          doi: null,
          publicationDate: `${year}-06-01`,
          venue: null,
          landingPageUrl: null,
          pdfUrl: null,
          authors: [],
          references: { status: "not-requested" as const },
        },
      }));
    const a = branch("A", 2020),
      b = branch("B", 2025);
    const projection = (nodes: GraphProjection["nodes"]): GraphProjection => ({
      nodes: [root, ...nodes],
      edges: [],
      contextRoot: null,
      scopeCount: nodes.length + 1,
    });
    const parents = new Map([
      ...a.map((node) => [node.id, "A"] as const),
      ...b.map((node) => [node.id, "B"] as const),
    ]);
    const first = mapDrawingOverview(
      projection([...a, ...b]),
      projection([...a, ...b]),
      ["W1", ""],
      parents,
    );
    const reversed = mapDrawingOverview(
      projection([...b, ...a]),
      projection([...b, ...a]),
      ["W1", ""],
      parents,
    );
    assert.lengthOf(first.scope.nodes, 200);
    assert.isAbove(
      first.scope.nodes.filter((node) => node.id[0] === "A").length,
      50,
    );
    assert.isAbove(
      first.scope.nodes.filter((node) => node.id[0] === "B").length,
      50,
    );
    assert.deepEqual(
      first.scope.nodes.map((node) => node.id).sort(),
      reversed.scope.nodes.map((node) => node.id).sort(),
    );
  });

  it("keeps the visible parent path of every sampled second-hop work", function () {
    const root = { id: "W1", depth: 0, metadata: null };
    const parents = new Map<string, string>();
    const first = Array.from({ length: 180 }, (_, index) => ({
      id: `A${String(index).padStart(3, "0")}`,
      depth: 1,
      metadata: null,
    }));
    const second = first.map((parent, index) => {
      const id = `B${String(index).padStart(3, "0")}`;
      parents.set(id, parent.id);
      return { id, depth: 2, metadata: null };
    });
    const edges = [
      ...Array.from({ length: 2100 }, () => ({
        citing: "A090",
        referenced: "A045",
        evidence: [],
        disputed: false,
      })),
      ...first.map((node) => ({
        citing: node.id,
        referenced: root.id,
        evidence: [],
        disputed: false,
      })),
      ...second.map((node) => ({
        citing: node.id,
        referenced: parents.get(node.id)!,
        evidence: [],
        disputed: false,
      })),
    ];
    const projection: GraphProjection = {
      nodes: [root, ...first, ...second],
      edges,
      contextRoot: null,
      scopeCount: 361,
    };
    const overview = mapDrawingOverview(
      projection,
      projection,
      [root.id],
      parents,
    );
    const shown = new Set(overview.visible.nodes.map((node) => node.id));
    assert.lengthOf(overview.visible.nodes, 200);
    assert.isAbove(
      overview.visible.nodes.filter((node) => node.depth === 2).length,
      0,
    );
    for (const node of overview.visible.nodes.filter(
      (candidate) => candidate.depth === 2,
    )) {
      const parent = parents.get(node.id)!;
      assert.isTrue(
        shown.has(parent),
        `${node.id} retains its first-hop source`,
      );
      assert.isTrue(
        overview.visible.edges.some(
          (edge) => edge.citing === node.id && edge.referenced === parent,
        ),
      );
    }
    const reversed: GraphProjection = {
      ...projection,
      nodes: [root, ...[...second].reverse(), ...[...first].reverse()],
      edges: [...edges].reverse(),
    };
    assert.deepEqual(
      overview.visible.nodes.map((node) => node.id).sort(),
      mapDrawingOverview(reversed, reversed, [root.id], parents)
        .visible.nodes.map((node) => node.id)
        .sort(),
    );
  });

  it("balances a selected hub's neighbors regardless of edge order", function () {
    const root = { id: "W1", depth: 0, metadata: null };
    const hub = { id: "W2", depth: 1, metadata: null };
    const neighbors = Array.from({ length: 300 }, (_, index) => ({
      id: `N${String(index).padStart(3, "0")}`,
      depth: 2,
      metadata: {
        id: `N${index}`,
        title: null,
        doi: null,
        publicationDate: `${index < 150 ? 2020 : 2025}-06-01`,
        venue: null,
        landingPageUrl: null,
        pdfUrl: null,
        authors: [],
        references: { status: "not-requested" as const },
      },
    }));
    const edges = neighbors.map((node) => ({
      citing: node.id,
      referenced: hub.id,
      evidence: [],
      disputed: false,
    }));
    const projection: GraphProjection = {
      nodes: [root, hub, ...neighbors],
      edges,
      contextRoot: null,
      scopeCount: 302,
    };
    const overview = mapDrawingOverview(projection, projection, [
      root.id,
      hub.id,
    ]);
    const reversed: GraphProjection = {
      ...projection,
      edges: [...edges].reverse(),
    };
    assert.deepEqual(
      overview.visible.nodes.map((node) => node.id).sort(),
      mapDrawingOverview(reversed, reversed, [root.id, hub.id])
        .visible.nodes.map((node) => node.id)
        .sort(),
    );
    const shown = overview.visible.nodes.map((node) => node.id);
    assert.isAbove(shown.filter((id) => id.startsWith("N0")).length, 50);
    assert.isAbove(shown.filter((id) => id.startsWith("N2")).length, 50);
    assert.lengthOf(overview.visible.edges, 198);
  });

  it("reserves overview lines for the selected paper before unrelated edges", function () {
    const nodes = Array.from({ length: 200 }, (_, index) => ({
      id: `W${index + 1}`,
      depth: index ? 1 : 0,
      metadata: null,
    }));
    const unrelated = Array.from({ length: 2100 }, (_, index) => ({
      citing: `W${2 + Math.floor(index / 198)}`,
      referenced: `W${2 + (index % 198)}`,
      evidence: [],
      disputed: false,
    }));
    const selectedEdge = {
      citing: "W200",
      referenced: "W2",
      evidence: [],
      disputed: false,
    };
    const projection: GraphProjection = {
      nodes,
      edges: [...unrelated, selectedEdge],
      contextRoot: null,
      scopeCount: nodes.length,
    };
    const overview = mapDrawingOverview(projection, projection, ["W1", "W200"]);
    assert.isTrue(overview.limited);
    assert.lengthOf(overview.visible.edges, 2000);
    assert.strictEqual(overview.visible.edges[0], selectedEdge);
    assert.notInclude(overview.visible.edges, unrelated[2099]);
    assert.lengthOf(projection.edges, 2101, "the accepted graph is unchanged");
  });

  it("starts requested frontier reads after an explicit refresh of a paused Map", async function () {
    const references: Record<string, string[]> = {
      W1: ["W2"],
      W2: ["W3"],
      W3: [],
    };
    const work = (id: string) => ({
      id,
      title: id,
      referenced_works: references[id] ?? [],
    });
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async (query) => {
        if (query.kind === "work") return work(query.target.value);
        if (query.kind === "batch") return { results: query.ids.map(work) };
        throw new Error("Unexpected citing request");
      }),
    );
    const session = new PaperMapSession(
      service,
      { kind: "id", value: "W1" },
      "references",
    );
    const exploration = new MapExploration(
      session,
      () => undefined,
      () => undefined,
    );
    try {
      await session.load();
      exploration.setLevel(2);
      exploration.pauseByUser();
      exploration.beginRefresh();
      await session.refresh();
      await exploration.start();
      assert.include(
        session.state.expansions.map((branch) => branch.source),
        "W2",
      );
      assert.include(
        projectCitationGraph(session.state.graph!).nodes.map((node) => node.id),
        "W3",
      );
    } finally {
      exploration.pause();
      session.dispose();
      await service.dispose();
    }
  });

  it("reads a shared frontier once and keeps promoted lobes visible when Level falls", async function () {
    const references: Record<string, string[]> = {
      W1: ["W2", "W3"],
      W2: ["W4"],
      W3: ["W4"],
      W4: ["W5"],
      W5: [],
    };
    const work = (id: string) => ({
      id,
      title: id,
      publication_date: "2024-01-01",
      referenced_works: references[id] ?? [],
    });
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async (query) => {
        if (query.kind === "work") return work(query.target.value);
        if (query.kind === "batch") return { results: query.ids.map(work) };
        throw new Error("Unexpected citing request");
      }),
    );
    const session = new PaperMapSession(
      service,
      { kind: "id", value: "W1" },
      "references",
      undefined,
      1,
    );
    const exploration = new MapExploration(
      session,
      () => undefined,
      () => undefined,
    );
    try {
      exploration.setLevel(2);
      await session.load();
      await exploration.start();
      assert.equal(exploration.progress(session.state).completeLevel, 2);
      assert.sameMembers(
        session.state.expansions.map((branch) => branch.source),
        ["W2", "W3"],
      );
      assert.isTrue(exploration.promote("W2"));
      await exploration.start();
      assert.equal(session.state.expansions.length, 2);
      assert.isTrue(exploration.promote("W4"));
      await exploration.start();
      assert.include(
        projectCitationGraph(session.state.graph!).nodes.map((node) => node.id),
        "W5",
      );
      assert.sameMembers(
        [...exploration.requiredSources()],
        ["W2", "W3", "W4"],
      );
      exploration.setLevel(1);
      assert.isTrue(exploration.visibleIds(session.state.graph!).has("W5"));
      assert.sameMembers([...exploration.requiredSources()], ["W2", "W4"]);
      exploration.removeCore("W4");
      assert.isFalse(exploration.visibleIds(session.state.graph!).has("W5"));
      assert.isTrue(exploration.visibleIds(session.state.graph!).has("W4"));
      assert.sameMembers([...exploration.requiredSources()], ["W2"]);
      assert.lengthOf(
        session.state.expansions.filter((branch) => branch.source === "W4"),
        1,
        "a promoted source retains one shared read job",
      );
    } finally {
      exploration.pause();
      session.dispose();
      await service.dispose();
    }
  });
});
