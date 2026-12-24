import { assert } from "chai";
import {
  CitationGraphModel,
  graphLocalId,
  projectCitationGraph,
  type GraphDirection,
  type GraphOperation,
} from "../src/modules/citationGraph";
import { parseRelationshipWork } from "../src/modules/relationshipData";

function fixture(direction: GraphDirection = "references") {
  const model = new CitationGraphModel({
    kind: "paper",
    root: "W1",
    direction,
  });
  let revision = 0;
  function page(
    token: GraphOperation | undefined,
    ids: string[],
    status: "partial" | "complete" | "unavailable" = "complete",
  ) {
    assert.isDefined(token);
    return model.acceptNeighborhood(token!, {
      revision: ++revision,
      retrievedAt: revision * 100,
      value: { ids, status },
    });
  }
  function work(id: string, references?: string[] | null, title = id) {
    return model.acceptWorks(model.hydrationToken(), [
      {
        revision: ++revision,
        retrievedAt: revision * 100,
        value: parseRelationshipWork(
          { id, title, referenced_works: references },
          references === undefined ? "metadata" : "references",
        ),
      },
    ]);
  }
  const view = () => projectCitationGraph(model.snapshot());
  const ids = () => view().nodes.map((n) => n.id);
  const edges = () =>
    view()
      .edges.map((e) => `${e.citing}>${e.referenced}`)
      .sort();
  return { model, page, work, view, ids, edges };
}

describe("Citation graph scope and evidence", function () {
  it("collapse removes outside members but keeps evidence between surviving nodes", function () {
    const f = fixture();
    f.page(f.model.beginBase(), ["W2", "W3"]);
    f.page(f.model.beginExpansion("W2", "references"), ["W3", "W4"]);
    f.model.collapse("W2", "references");
    assert.notInclude(f.ids(), "W4");
    assert.include(f.edges(), "W2>W3");
    f.model.resetToBase();
    assert.include(f.edges(), "W2>W3");
    assert.isUndefined(f.model.beginExpansion("W2", "references"));
    assert.include(f.ids(), "W4");
    assert.equal(f.view().nodes.find((n) => n.id === "W4")!.depth, 2);
  });

  it("refresh replaces only its own edge support, including empty incoming lists", function () {
    const f = fixture();
    f.page(f.model.beginBase(), ["W2", "W3"]);
    f.work("W2", ["W3"]);
    f.page(f.model.beginExpansion("W3", "citing"), ["W2"]);
    f.page(f.model.beginExpansion("W3", "citing", true), []);
    const edge = f
      .view()
      .edges.find((e) => e.citing === "W2" && e.referenced === "W3")!;
    assert.lengthOf(edge.evidence, 1);
    assert.equal(edge.evidence[0].kind, "references");
    assert.isTrue(edge.disputed);
    f.work("W2", []);
    assert.notInclude(f.edges(), "W2>W3");
  });

  it("does not retain caller-owned mutable ID arrays", function () {
    const f = fixture();
    const members = ["W2"];
    f.page(f.model.beginBase(), members);
    members.push("W3");
    assert.deepEqual(f.ids(), ["W1", "W2"]);
    const seeds = ["W2"];
    const collection = new CitationGraphModel({ kind: "collection", seeds });
    seeds.push("W3");
    assert.lengthOf(projectCitationGraph(collection.snapshot()).nodes, 1);
  });

  it("adds in-scope cross-links without inserting outside references", function () {
    const f = fixture();
    f.page(f.model.beginBase(), ["https://openalex.org/W2", "w3", "W4", "W2"]);
    f.work("W2", ["W3", "W5"]);
    assert.sameMembers(f.ids(), ["W1", "W2", "W3", "W4"]);
    assert.deepEqual(f.edges(), ["W1>W2", "W1>W3", "W1>W4", "W2>W3"]);
    assert.isNull(f.view().nodes.find((n) => n.id === "W4")!.metadata);
  });

  it("always directs incoming edges from the citing work toward the root", function () {
    const f = fixture("citing");
    f.page(f.model.beginBase(), ["W2", "W3"]);
    f.work("W2", ["W1", "W3"]);
    assert.deepEqual(f.edges(), ["W2>W1", "W2>W3", "W3>W1"]);
    assert.lengthOf(
      f.view().edges.find((e) => e.referenced === "W1" && e.citing === "W2")!
        .evidence,
      2,
    );
  });

  it("uses expansion provenance for depth, not ordinary short citation paths", function () {
    const f = fixture();
    f.page(f.model.beginBase(), ["W2", "W3"]);
    f.page(f.model.beginExpansion("W2", "references"), ["W4"]);
    f.page(f.model.beginExpansion("W4", "citing"), ["W5"]);
    f.work("W1", ["W2", "W3", "W5"]);
    assert.equal(f.view().nodes.find((n) => n.id === "W5")!.depth, 3);
    assert.include(f.edges(), "W5>W4");
    f.page(f.model.beginBase(true), ["W2", "W3", "W5"]);
    assert.equal(f.view().nodes.find((n) => n.id === "W5")!.depth, 1);
  });

  it("preserves shared descendants and removes disconnected cyclic expansions", function () {
    const f = fixture();
    f.page(f.model.beginBase(), ["W2", "W3"]);
    f.page(f.model.beginExpansion("W2", "references"), ["W4"]);
    f.page(f.model.beginExpansion("W3", "references"), ["W4"]);
    f.page(f.model.beginExpansion("W4", "references"), ["W5"]);
    f.page(f.model.beginExpansion("W5", "references"), ["W4"]);
    f.model.collapse("W2", "references");
    assert.includeMembers(f.ids(), ["W4", "W5"]);
    f.model.collapse("W3", "references");
    assert.sameMembers(f.ids(), ["W1", "W2", "W3"]);
    assert.deepEqual(
      f.model.snapshot().neighborhoods.map((n) => n.key),
      ["base"],
    );
  });

  it("does not let cross-links preserve a collapsed branch", function () {
    const f = fixture();
    f.page(f.model.beginBase(), ["W2", "W3"]);
    f.page(f.model.beginExpansion("W2", "references"), ["W4"]);
    f.work("W3", ["W4"]);
    f.model.collapse("W2", "references");
    assert.notInclude(f.ids(), "W4");
  });

  it("deduplicates repeated expansion requests and keeps completed empty results", function () {
    const f = fixture();
    const base = f.model.beginBase();
    assert.strictEqual(f.model.beginExpansion("W1", "references"), base);
    f.page(base, ["W2"]);
    const token = f.model.beginExpansion("W2", "references");
    assert.strictEqual(token, f.model.beginExpansion("W2", "references"));
    f.page(token, []);
    assert.isUndefined(f.model.beginExpansion("W2", "references"));
    assert.lengthOf(f.model.snapshot().neighborhoods, 2);
    assert.isUndefined(f.model.beginExpansion("W9", "citing"));
  });

  it("publishes initial partial pages and keeps each observation's retrieval time", function () {
    const f = fixture("citing");
    const token = f.model.beginBase();
    f.page(token, ["W2"], "partial");
    assert.sameMembers(f.ids(), ["W1", "W2"]);
    f.page(token, ["W2", "W3"]);
    assert.sameMembers(f.ids(), ["W1", "W2", "W3"]);
    assert.deepEqual(
      f
        .view()
        .edges.find((e) => e.citing === "W2")!
        .evidence.map((e) => e.retrievedAt),
      [100, 200],
    );
  });

  it("stages refresh membership until complete and prunes now-unreachable operations", function () {
    const f = fixture("citing");
    f.page(f.model.beginBase(), ["W2", "W3"]);
    f.page(f.model.beginExpansion("W2", "references"), ["W4"]);
    const detached = f.model.beginExpansion("W4", "citing");
    const refresh = f.model.beginBase(true);
    f.page(refresh, ["W3", "W5"], "partial");
    assert.sameMembers(f.ids(), ["W1", "W2", "W3", "W4"]);
    f.page(refresh, ["W6"]);
    assert.sameMembers(f.ids(), ["W1", "W3", "W5", "W6"]);
    assert.isFalse(f.page(detached, ["W7"]));
  });

  it("pauses and continues staged replacement without accepting cancelled replies", function () {
    const f = fixture("citing");
    f.page(f.model.beginBase(), ["W2"]);
    const refresh = f.model.beginBase(true)!;
    f.page(refresh, ["W3"], "partial");
    f.model.cancel(refresh);
    assert.isFalse(f.page(refresh, ["W9"]));
    assert.sameMembers(f.ids(), ["W1", "W2"]);
    assert.deepEqual(f.model.staged(refresh)!.ids, ["W3"]);
    const resumed = f.model.beginBase();
    assert.notStrictEqual(resumed, refresh);
    assert.isFalse(f.page(refresh, ["W9"]));
    f.page(resumed, ["W4"]);
    assert.sameMembers(f.ids(), ["W1", "W3", "W4"]);
  });

  it("collapse during refresh invalidates staged and dependent late results", function () {
    const f = fixture();
    f.page(f.model.beginBase(), ["W2"]);
    f.page(f.model.beginExpansion("W2", "citing"), ["W3"]);
    const refresh = f.model.beginExpansion("W2", "citing", true);
    f.page(refresh, ["W4"], "partial");
    f.model.collapse("W2", "citing");
    assert.isFalse(f.page(refresh, ["W5"]));
    assert.sameMembers(f.ids(), ["W1", "W2"]);
  });

  it("distinguishes unavailable from empty and never erases known membership on failure", function () {
    const f = fixture();
    f.page(f.model.beginBase(), [], "unavailable");
    assert.equal(f.model.snapshot().neighborhoods[0].status, "unavailable");
    f.page(f.model.beginBase(), ["W2"]);
    f.page(f.model.beginBase(true), [], "unavailable");
    assert.include(f.ids(), "W2");
    f.page(f.model.beginBase(true), []);
    assert.deepEqual(f.ids(), ["W1"]);
    assert.equal(f.model.snapshot().neighborhoods[0].status, "complete");
  });

  it("replaces superseded evidence while preserving independent disagreement", function () {
    const f = fixture("citing");
    f.page(f.model.beginBase(), ["W2"]);
    f.work("W2", ["W1"]);
    f.work("W2", []);
    const edge = f.view().edges[0];
    assert.lengthOf(edge.evidence, 1);
    assert.equal(edge.evidence[0].kind, "citing");
    assert.equal(edge.evidence[0].retrievedAt, 100);
    assert.isTrue(edge.disputed);
    f.page(f.model.beginBase(true), []);
    assert.isEmpty(f.edges());
  });

  it("does not union superseded outgoing hydration and neighborhood snapshots", function () {
    const f = fixture();
    f.page(f.model.beginBase(), ["W2", "W3"]);
    f.work("W2", ["W3"]);
    f.page(f.model.beginExpansion("W2", "references"), []);
    assert.notInclude(f.edges(), "W2>W3");
    f.work("W2", ["W3"]);
    assert.include(f.edges(), "W2>W3");
    f.work("W2", null);
    f.work("W2", undefined, "Updated title");
    assert.include(f.edges(), "W2>W3");
    assert.equal(
      f.view().nodes.find((n) => n.id === "W2")!.metadata!.title,
      "Updated title",
    );
  });

  it("filters visibility only, retains context root and never bridges hidden nodes", function () {
    const f = fixture();
    f.page(f.model.beginBase(), ["W2"]);
    f.page(f.model.beginExpansion("W2", "references"), ["W3"]);
    const snapshot = f.model.snapshot();
    const filtered = projectCitationGraph(snapshot, (n) => n.id === "W3");
    assert.deepEqual(
      filtered.nodes.map((n) => n.id),
      ["W1", "W3"],
    );
    assert.equal(filtered.contextRoot, "W1");
    assert.equal(filtered.scopeCount, 3);
    assert.isEmpty(filtered.edges);
    assert.strictEqual(f.model.snapshot(), snapshot);
    assert.lengthOf(f.view().nodes, 3);
  });

  it("collection seeds include unresolved locals without an artificial root", function () {
    const local = graphLocalId(1, "ABCDEF12");
    const model = new CitationGraphModel({
      kind: "collection",
      seeds: ["w2", local, "W2", "W3"],
    });
    assert.isUndefined(model.beginBase());
    model.acceptWorks(model.hydrationToken(), [
      {
        revision: 1,
        retrievedAt: 0,
        value: parseRelationshipWork(
          { id: "W2", referenced_works: ["W3", "W9"] },
          "references",
        ),
      },
    ]);
    const view = projectCitationGraph(model.snapshot());
    assert.lengthOf(view.nodes, 3);
    assert.isTrue(view.nodes.every((n) => n.depth === 0));
    assert.lengthOf(view.edges, 1);
    assert.isNull(view.contextRoot);
    assert.isEmpty(projectCitationGraph(model.snapshot(), () => false).nodes);
  });

  it("retains immutable historical facts and invalidates old operation/hydration tokens", function () {
    const f = fixture();
    f.page(f.model.beginBase(), ["W2"]);
    f.work("W2", [], "Old title");
    const history = f.model.snapshot();
    const operation = f.model.beginExpansion("W2", "citing");
    const hydration = f.model.hydrationToken();
    f.work("W2", [], "New title");
    f.page(f.model.beginBase(true), ["W3"]);
    f.model.restore(history);
    assert.sameMembers(f.ids(), ["W1", "W2"]);
    assert.equal(
      f.view().nodes.find((n) => n.id === "W2")!.metadata!.title,
      "Old title",
    );
    assert.isFalse(f.page(operation, ["W4"]));
    assert.isFalse(f.model.acceptWorks(hydration, []));
    assert.isTrue(Object.isFrozen(history));
    assert.isTrue(Object.isFrozen(history.works[0].value.references));
    assert.isTrue(Object.isFrozen(history.neighborhoods[0].ids));
  });

  it("reset removes expansion scope but leaves reusable base and independent filters", function () {
    const f = fixture();
    f.page(f.model.beginBase(), ["W2"]);
    f.page(f.model.beginExpansion("W2", "references"), ["W3"]);
    const late = f.model.beginExpansion("W3", "citing");
    f.model.resetToBase();
    assert.isFalse(f.page(late, ["W4"]));
    assert.sameMembers(f.ids(), ["W1", "W2"]);
    assert.lengthOf(
      projectCitationGraph(f.model.snapshot(), (n) => n.depth === 0).nodes,
      1,
    );
  });

  it("rejects invalid IDs and stale stamps atomically, including foreign model tokens", function () {
    const f = fixture();
    const token = f.model.beginBase()!;
    assert.throws(() => f.page(token, ["W2", "bad-id"]));
    assert.deepEqual(f.ids(), ["W1"]);
    f.page(token, ["W2"]);
    const foreign = fixture().model.beginBase()!;
    assert.isFalse(f.page(foreign, ["W9"]));
    const refresh = f.model.beginBase(true)!;
    assert.isFalse(
      f.model.acceptNeighborhood(refresh, {
        revision: 1,
        retrievedAt: 1,
        value: { ids: [], status: "complete" },
      }),
    );
    assert.include(f.ids(), "W2");
    assert.throws(() => f.page(refresh, ["W3"], "partial"));
  });
});
