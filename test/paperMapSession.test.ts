import { assert } from "chai";
import { PaperMapSession } from "../src/modules/paperMapSession";
import { RelationshipService } from "../src/modules/relationshipService";
import { OpenAlexRelationshipReader } from "../src/modules/openAlexRelationships";
import {
  projectCitationGraph,
  type GraphDirection,
} from "../src/modules/citationGraph";
import type { RelationshipQuery } from "../src/modules/relationshipData";
import { clearOpenAlexRequestAdmission } from "../src/modules/openalex";
import {
  clearOpenAlexCredentialCache,
  initializeOpenAlexCredential,
} from "../src/modules/openAlexCredentialStore";

function fixture(
  read: (q: RelationshipQuery) => Promise<unknown>,
  direction: GraphDirection = "references",
  budget = 4,
  capacity?: number,
) {
  const requests: RelationshipQuery[] = [];
  const service = new RelationshipService(
    new OpenAlexRelationshipReader(async (q) => {
      requests.push(q);
      return read(q);
    }),
    capacity,
  );
  const session = new PaperMapSession(
    service,
    { kind: "id", value: "W1" },
    direction,
    () => undefined,
    budget,
  );
  const graph = () => projectCitationGraph(session.state.graph!);
  return { service, session, requests, graph };
}
const source = (references: string[] = ["W2", "W3"]) => ({
  id: "W1",
  title: "Root",
  referenced_works: references,
});
const work = (id: string, references: string[] = []) => ({
  id,
  title: id,
  referenced_works: references,
});
const page = (ids: string[], next: string | null, count = 2) => ({
  results: ids.map((id) => work(id, ["W1"])),
  meta: { count, next_cursor: next },
});

describe("Paper Map read sessions", function () {
  it("evicts only explicitly inactive owners and accounts for retained view state", async function () {
    const f = fixture(
      async (q) =>
        q.kind === "work"
          ? source(["W2"])
          : { results: q.kind === "batch" ? q.ids.map((id) => work(id)) : [] },
      "references",
      4,
      6000,
    );
    await f.session.load();
    const owner = {};
    const unregister = f.service.register(owner, () => undefined);
    assert.throws(() => f.service.reserve(owner, "x".repeat(5800)));
    assert.equal(f.session.state.phase, "ready");
    f.session.setEvictable(() => f.session.dispose());
    f.service.reserve(owner, "x".repeat(5800));
    assert.equal(f.session.state.phase, "disposed");
    unregister();
    const view = new PaperMapSession(
      f.service,
      { kind: "id", value: "W1" },
      "references",
      undefined,
      4,
      () => ({ search: "x".repeat(7000) }),
    );
    await view.load();
    assert.equal(view.state.phase, "paused");
    assert.isUndefined(view.state.graph);
    await f.service.dispose();
  });

  it("allows the root's other direction and prunes dependent branch operations after collapse", async function () {
    const f = fixture(async (q) =>
      q.kind === "work"
        ? work(q.target.value, q.target.value === "W1" ? ["W2"] : [])
        : q.kind === "batch"
          ? {
              results: q.ids.map((id) =>
                work(id, id === "W2" ? ["W4"] : id === "W4" ? ["W5"] : []),
              ),
            }
          : page(["W6"], null),
    );
    await f.session.load();
    await f.session.expand("W2", "references");
    await f.session.expand("W4", "references");
    await f.session.expand("W1", "citing");
    assert.sameMembers(
      f.graph().nodes.map((n) => n.id),
      ["W1", "W2", "W4", "W5", "W6"],
    );
    f.session.collapse("W2", "references");
    assert.sameMembers(
      f.graph().nodes.map((n) => n.id),
      ["W1", "W2", "W6"],
    );
    assert.lengthOf(f.session.state.expansions, 1);
    f.session.collapse("W1", "citing");
    assert.sameMembers(
      f.graph().nodes.map((n) => n.id),
      ["W1", "W2"],
    );
    assert.lengthOf(f.session.state.graph!.neighborhoods, 1);
    await f.service.dispose();
  });

  it("retries unavailable expansion references without treating them as an empty result", async function () {
    let available = false;
    const f = fixture(async (q) =>
      q.kind === "work"
        ? q.target.value === "W1"
          ? source(["W2"])
          : available
            ? work("W2", ["W4"])
            : { id: "W2" }
        : {
            results:
              q.kind === "batch"
                ? q.ids.map((id) =>
                    id === "W2" && !available ? { id } : work(id),
                  )
                : [],
          },
    );
    await f.session.load();
    await f.session.expand("W2", "references");
    assert.equal(f.session.state.phase, "unavailable");
    assert.notInclude(
      f.graph().nodes.map((n) => n.id),
      "W4",
    );
    available = true;
    await f.session.expand("W2", "references");
    assert.equal(f.session.state.phase, "ready");
    assert.include(
      f.graph().nodes.map((n) => n.id),
      "W4",
    );
    await f.service.dispose();
  });

  it("rejects an oversized expansion without publishing it or losing the base", async function () {
    const f = fixture(
      async (q) =>
        q.kind === "work"
          ? source(["W2"])
          : q.kind === "batch"
            ? { results: q.ids.map((id) => work(id)) }
            : page(
                Array.from({ length: 100 }, (_, i) => `W${i + 10}`),
                null,
              ),
      "references",
      4,
      14000,
    );
    await f.session.load();
    const before = f.session.state.graph;
    await f.session.expand("W2", "citing");
    assert.equal(f.session.state.phase, "paused");
    assert.sameMembers(
      f.graph().nodes.map((n) => n.id),
      ["W1", "W2"],
    );
    assert.deepEqual(
      f.session.state.graph?.neighborhoods,
      before?.neighborhoods,
    );
    f.session.collapse("W2", "citing");
    assert.isEmpty(f.session.state.expansions);
    await f.service.dispose();
  });

  it("does not recreate a queued branch collapsed while the base refresh is pending", async function () {
    let refreshing = false;
    let release!: (value: unknown) => void;
    const f = fixture(async (q) =>
      q.kind === "work"
        ? refreshing
          ? new Promise((resolve) => {
              release = resolve;
            })
          : source(["W2"])
        : {
            results:
              q.kind === "batch"
                ? q.ids.map((id) => work(id, id === "W2" ? ["W4"] : []))
                : [],
          },
    );
    await f.session.load();
    await f.session.expand("W2", "references");
    const before = f.requests.length;
    refreshing = true;
    const loading = f.session.refresh();
    await new Promise((resolve) => setTimeout(resolve, 0));
    f.session.collapse("W2", "references");
    release(source(["W2"]));
    await loading;
    assert.sameMembers(
      f.graph().nodes.map((n) => n.id),
      ["W1", "W2"],
    );
    assert.isEmpty(f.session.state.expansions);
    assert.isFalse(
      f.requests
        .slice(before)
        .some((q) => q.kind === "work" && q.target.value === "W2"),
    );
    await f.service.dispose();
  });

  it("keeps a failing branch refresh readable and retries only that operation", async function () {
    let refresh = false;
    let fail = true;
    const f = fixture(async (q) => {
      if (q.kind === "work")
        return work(q.target.value, q.target.value === "W1" ? ["W2"] : []);
      if (q.kind === "batch") return { results: q.ids.map((id) => work(id)) };
      if (refresh && fail) throw new Error("offline branch");
      return page([refresh ? "W5" : "W4"], null);
    });
    await f.session.load();
    await f.session.expand("W2", "citing");
    refresh = true;
    await f.session.refresh();
    // The shared run budget stops at the branch's source read.
    if (f.session.state.phase === "paused") await f.session.resume();
    assert.equal(f.session.state.phase, "error");
    assert.include(
      f.graph().nodes.map((n) => n.id),
      "W4",
    );
    const before = f.requests.length;
    fail = false;
    await f.session.resume();
    assert.sameMembers(
      f.graph().nodes.map((n) => n.id),
      ["W1", "W2", "W5"],
    );
    assert.isTrue(f.requests.slice(before).every((q) => q.kind === "citing"));
    await f.service.dispose();
  });

  it("expands one hop, keeps shared branches on collapse and reuses retained citing facts", async function () {
    const f = fixture(async (q) =>
      q.kind === "work"
        ? q.target.value === "W1"
          ? source()
          : work(q.target.value)
        : q.kind === "citing"
          ? page(["W4"], null)
          : {
              results: q.ids.map((id) =>
                work(id, id === "W2" || id === "W3" ? ["W4"] : ["W9"]),
              ),
            },
    );
    await f.session.load();
    await f.session.expand("W2", "references");
    await f.session.expand("W3", "references");
    assert.sameMembers(
      f.graph().nodes.map((n) => n.id),
      ["W1", "W2", "W3", "W4"],
    );
    assert.equal(f.session.state.source?.value.id, "W1");
    assert.equal(f.session.state.total, 2);
    f.session.collapse("W2", "references");
    assert.include(
      f.graph().nodes.map((n) => n.id),
      "W4",
    );
    f.session.collapse("W3", "references");
    assert.notInclude(
      f.graph().nodes.map((n) => n.id),
      "W4",
    );
    await f.session.expand("W2", "citing");
    assert.include(
      f.graph().edges.map((e) => `${e.citing}>${e.referenced}`),
      "W4>W2",
    );
    f.session.collapse("W2", "citing");
    const before = f.requests.length;
    await f.session.expand("W2", "citing");
    assert.equal(f.session.state.phase, "ready");
    assert.equal(f.requests.length, before);
    assert.include(
      f.graph().nodes.map((n) => n.id),
      "W4",
    );
    await f.session.expand("W99", "references");
    assert.equal(f.requests.length, before);
    await f.service.dispose();
  });

  it("serializes repeated expansion, rejects a late collapsed branch, and permits retry", async function () {
    let release!: (value: unknown) => void;
    const f = fixture(async (q) =>
      q.kind === "work"
        ? source()
        : q.kind === "batch"
          ? { results: q.ids.map((id) => work(id)) }
          : new Promise((resolve) => {
              release = resolve;
            }),
    );
    await f.session.load();
    const first = f.session.expand("W2", "citing");
    assert.strictEqual(f.session.expand("W2", "citing"), first);
    await new Promise((resolve) => setTimeout(resolve, 0));
    f.session.collapse("W2", "citing");
    release(page(["W4"], null));
    await first;
    assert.sameMembers(
      f.graph().nodes.map((n) => n.id),
      ["W1", "W2", "W3"],
    );
    assert.isEmpty(f.session.state.expansions);
    const retry = f.session.expand("W2", "citing");
    await new Promise((resolve) => setTimeout(resolve, 0));
    release(page(["W5"], null));
    await retry;
    assert.include(
      f.graph().nodes.map((n) => n.id),
      "W5",
    );
    assert.notInclude(
      f.graph().nodes.map((n) => n.id),
      "W4",
    );
    await f.service.dispose();
  });

  it("retains paged expansion cursors across switching and resumes the base separately", async function () {
    const f = fixture(
      async (q) =>
        q.kind === "work"
          ? q.target.value === "W1"
            ? source()
            : work(q.target.value)
          : q.kind === "batch"
            ? { results: q.ids.map((id) => work(id)) }
            : page(
                [q.cursor === "*" ? "W4" : "W5"],
                q.cursor === "*" ? "next" : null,
              ),
      "references",
      1,
    );
    await f.session.load();
    assert.equal(f.session.state.phase, "paused");
    await f.session.expand("W2", "citing");
    await f.session.resume();
    assert.include(
      f.graph().nodes.map((n) => n.id),
      "W4",
    );
    await f.session.resumeBase();
    assert.equal(f.session.state.basePhase, "ready");
    await f.session.expand("W2", "citing");
    assert.include(
      f.graph().nodes.map((n) => n.id),
      "W5",
    );
    assert.deepEqual(
      f.requests.filter((q) => q.kind === "citing").map((q) => q.cursor),
      ["*", "next"],
    );
    await f.service.dispose();
  });

  it("refreshes base before surviving branches under one budget and prunes orphan branches", async function () {
    let refreshed = false;
    const refs = (id: string) =>
      id === "W1"
        ? refreshed
          ? ["W2"]
          : ["W2", "W3"]
        : id === "W2"
          ? refreshed
            ? ["W5"]
            : ["W4"]
          : id === "W3"
            ? ["W6"]
            : [];
    const f = fixture(
      async (q) =>
        q.kind === "work"
          ? work(q.target.value, refs(q.target.value))
          : {
              results:
                q.kind === "batch" ? q.ids.map((id) => work(id, refs(id))) : [],
            },
      "references",
      2,
    );
    await f.session.load();
    await f.session.expand("W2", "references");
    await f.session.expand("W3", "references");
    refreshed = true;
    const before = f.requests.length;
    await f.session.refresh();
    assert.equal(f.session.state.phase, "paused");
    assert.equal(f.session.state.active?.source, "W2");
    assert.sameMembers(
      f.graph().nodes.map((n) => n.id),
      ["W1", "W2", "W4"],
    );
    assert.equal(f.requests.length - before, 2);
    await f.session.resume();
    assert.sameMembers(
      f.graph().nodes.map((n) => n.id),
      ["W1", "W2", "W5"],
    );
    assert.lengthOf(f.session.state.expansions, 1);
    assert.isFalse(
      f.requests
        .slice(before)
        .some((q) => q.kind === "work" && q.target.value === "W3"),
    );
    await f.service.dispose();
  });

  it("stages a branch refresh and collapse prevents its queued or late resurrection", async function () {
    let refresh = false;
    let release!: (value: unknown) => void;
    const f = fixture(async (q) =>
      q.kind === "work"
        ? work(q.target.value, q.target.value === "W1" ? ["W2"] : [])
        : q.kind === "batch"
          ? { results: q.ids.map((id) => work(id)) }
          : !refresh
            ? page(["W4"], null)
            : q.cursor === "*"
              ? page(["W5"], "next")
              : new Promise((resolve) => {
                  release = resolve;
                }),
    );
    await f.session.load();
    await f.session.expand("W2", "citing");
    refresh = true;
    await f.session.refresh();
    assert.include(
      f.graph().nodes.map((n) => n.id),
      "W4",
    );
    assert.notInclude(
      f.graph().nodes.map((n) => n.id),
      "W5",
    );
    const loading = f.session.resume();
    await new Promise((resolve) => setTimeout(resolve, 0));
    f.session.collapse("W2", "citing");
    release(page(["W6"], null));
    await loading;
    assert.sameMembers(
      f.graph().nodes.map((n) => n.id),
      ["W1", "W2"],
    );
    assert.isEmpty(f.session.state.expansions);
    await f.service.dispose();
  });

  it("hydrates within-scope reference edges without fetching outside nodes", async function () {
    const f = fixture(async (q) =>
      q.kind === "work"
        ? source()
        : { results: [work("W2", ["W3", "W9"]), work("W3")] },
    );
    await f.session.load();
    assert.equal(f.session.state.phase, "ready");
    assert.sameMembers(
      f.graph().nodes.map((n) => n.id),
      ["W1", "W2", "W3"],
    );
    assert.include(
      f.graph().edges.map((e) => `${e.citing}>${e.referenced}`),
      "W2>W3",
    );
    assert.lengthOf(f.requests, 2);
    assert.isTrue(f.requests.every((q) => q.profile === "references"));
    await f.service.dispose();
  });

  it("bounds citing pages and continues the next cursor without reversing edges", async function () {
    const f = fixture(
      async (q) =>
        q.kind === "work"
          ? source([])
          : q.kind === "citing" && q.cursor === "*"
            ? page(["W2"], "next")
            : page(["W3"], null),
      "citing",
      2,
    );
    await f.session.load();
    assert.equal(f.session.state.phase, "paused");
    assert.lengthOf(f.graph().nodes, 2);
    await f.session.resume();
    assert.equal(f.session.state.phase, "ready");
    assert.sameMembers(
      f.graph().edges.map((e) => `${e.citing}>${e.referenced}`),
      ["W2>W1", "W3>W1"],
    );
    assert.deepEqual(
      f.requests.filter((q) => q.kind === "citing").map((q) => q.cursor),
      ["*", "next"],
    );
    await f.service.dispose();
  });

  it("retains old membership during paged refresh and commits replacement atomically", async function () {
    let refreshing = false;
    const f = fixture(
      async (q) =>
        q.kind === "work"
          ? source([])
          : !refreshing
            ? page(["W2"], null)
            : q.kind === "citing" && q.cursor === "*"
              ? page(["W3"], "next")
              : page(["W4"], null),
      "citing",
      2,
    );
    await f.session.load();
    const oldSource = f.session.state.source;
    refreshing = true;
    await f.session.refresh();
    assert.sameMembers(
      f.graph().nodes.map((n) => n.id),
      ["W1", "W2"],
    );
    assert.strictEqual(f.session.state.source, oldSource);
    assert.isTrue(f.session.state.refreshing);
    await f.session.resume();
    assert.sameMembers(
      f.graph().nodes.map((n) => n.id),
      ["W1", "W3", "W4"],
    );
    assert.isTrue(f.graph().nodes.every((n) => !!n.metadata));
    assert.isFalse(f.session.state.refreshing);
    await f.service.dispose();
  });

  it("preserves placeholders and retries only omitted or unavailable relation reads", async function () {
    let retry = false;
    const f = fixture(async (q) =>
      q.kind === "work"
        ? source()
        : retry
          ? { results: q.kind === "batch" ? q.ids.map((id) => work(id)) : [] }
          : { results: [{ id: "W2", title: "Missing references" }] },
    );
    await f.session.load();
    assert.equal(f.session.state.phase, "partial");
    assert.deepEqual(f.session.state.missing, ["W3"]);
    assert.deepEqual(f.session.state.unavailable, ["W2"]);
    assert.lengthOf(f.graph().nodes, 3);
    retry = true;
    await f.session.resume();
    assert.equal(f.session.state.phase, "ready");
    assert.lengthOf(
      f.requests.filter((q) => q.kind === "work"),
      1,
    );
    await f.service.dispose();
  });

  it("cancellation rejects late work and leaves another session usable", async function () {
    let release!: (value: unknown) => void;
    const f = fixture(
      async () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const load = f.session.load();
    await new Promise((resolve) => setTimeout(resolve, 0));
    f.session.cancel();
    release(source([]));
    await load;
    assert.equal(f.session.state.phase, "paused");
    assert.isUndefined(f.session.state.graph);
    f.session.dispose();
    const other = new PaperMapSession(
      f.service,
      { kind: "id", value: "W1" },
      "references",
    );
    const next = other.load();
    await new Promise((resolve) => setTimeout(resolve, 0));
    release(source([]));
    await next;
    assert.equal(other.state.phase, "ready");
    await f.service.dispose();
  });

  it("failed refresh preserves the prior graph and retries from the failed cursor", async function () {
    let refresh = false,
      fail = true;
    const f = fixture(async (q) => {
      if (q.kind === "work") return source([]);
      if (!refresh) return page(["W2"], null);
      if (q.kind === "citing" && q.cursor === "*") return page(["W3"], "next");
      if (fail) throw new Error("offline");
      return page(["W4"], null);
    }, "citing");
    await f.session.load();
    refresh = true;
    await f.session.refresh();
    assert.equal(f.session.state.phase, "error");
    assert.sameMembers(
      f.graph().nodes.map((n) => n.id),
      ["W1", "W2"],
    );
    fail = false;
    await f.session.resume();
    assert.sameMembers(
      f.graph().nodes.map((n) => n.id),
      ["W1", "W3", "W4"],
    );
    assert.lengthOf(
      f.requests.filter((q) => q.kind === "citing" && q.cursor === "*"),
      2,
    );
    await f.service.dispose();
  });

  it("detects longer cursor cycles without accepting the invalid page", async function () {
    const f = fixture(
      async (q) =>
        q.kind === "work"
          ? source([])
          : q.kind === "citing" && q.cursor === "*"
            ? page(["W2"], "b")
            : page(["W3"], "*"),
      "citing",
    );
    await f.session.load();
    assert.equal(f.session.state.phase, "error");
    assert.sameMembers(
      f.graph().nodes.map((n) => n.id),
      ["W1", "W2"],
    );
    await f.service.dispose();
  });

  it("capacity rejection does not publish the oversized graph", async function () {
    const f = fixture(
      async () => source(Array.from({ length: 500 }, (_, i) => `W${i + 2}`)),
      "references",
      4,
      1200,
    );
    await f.session.load();
    assert.equal(f.session.state.phase, "paused");
    assert.isUndefined(f.session.state.graph);
    await f.service.dispose();
  });

  it("does not confuse unavailable root references with an empty graph", async function () {
    const f = fixture(async () => ({ id: "W1", title: "No bibliography" }));
    await f.session.load();
    assert.equal(f.session.state.phase, "unavailable");
    assert.lengthOf(f.graph().nodes, 1);
    await f.service.dispose();
  });

  it("asks before each request that leaves the computer; a refusal pauses at its place without an error", async function () {
    const f = fixture(
      async (q) =>
        q.kind === "work"
          ? work(q.target.value)
          : q.kind === "batch"
            ? { results: q.ids.map((id) => work(id)) }
            : q.id === "W1"
              ? q.cursor === "*"
                ? page(["W2"], "next")
                : page(["W3"], null)
              : page([], null, 0),
      "citing",
    );
    let left = 2;
    let asked = 0;
    f.session.admit = () => {
      asked++;
      return left-- > 0;
    };
    await f.session.load();
    assert.equal(f.session.state.phase, "paused");
    assert.isUndefined(f.session.state.error);
    assert.equal(asked, 3);
    assert.lengthOf(f.requests, 2, "the refused one was not sent");
    left = 1;
    await f.session.resume();
    assert.equal(f.session.state.phase, "ready");
    assert.lengthOf(f.requests, 3);
    assert.propertyVal(f.requests[2], "cursor", "next");
    // The cache has W2 itself: only its citing page is asked for.
    asked = 0;
    left = 1;
    await f.session.expand("W2", "citing");
    assert.equal(f.session.state.phase, "ready");
    assert.equal(asked, 1);
    await f.service.dispose();
  });

  it("asks again for each repetition of a request that the server failed", async function () {
    this.timeout(15000);
    const original = Zotero.HTTP.request;
    clearOpenAlexRequestAdmission();
    await initializeOpenAlexCredential(
      {
        load: async () => "test-api-key",
        save: async () => undefined,
        remove: async () => undefined,
      },
      "",
    );
    let sent = 0;
    Zotero.HTTP.request = (async (
      method: string,
      url: string,
      options: object,
    ) => {
      // Zotero and the reporter of the tests use it too.
      if (!url.startsWith("https://api.openalex.org"))
        return original.call(Zotero.HTTP, method, url, options);
      sent++;
      if (sent < 3)
        throw { status: 500, xmlhttp: { getResponseHeader: () => null } };
      return { response: source([]) } as XMLHttpRequest;
    }) as typeof Zotero.HTTP.request;
    const service = new RelationshipService();
    const session = new PaperMapSession(
      service,
      { kind: "id", value: "W1" },
      "references",
    );
    let left = 1;
    let asked = 0;
    session.admit = () => {
      asked++;
      return left-- > 0;
    };
    try {
      await session.load();
      assert.equal(sent, 1);
      assert.equal(asked, 2, "the repetition is asked for");
      assert.equal(session.state.phase, "paused");
      assert.isUndefined(session.state.error);
      asked = 0;
      left = 5;
      await session.resume();
      assert.equal(session.state.phase, "ready");
      assert.equal(sent, 3);
      assert.equal(asked, 2, "one failed and one answered");
    } finally {
      Zotero.HTTP.request = original;
      clearOpenAlexRequestAdmission();
      clearOpenAlexCredentialCache();
      await service.dispose();
    }
  });

  it("refreshes the base alone and leaves the named branches to be read anew", async function () {
    const f = fixture(async (q) =>
      q.kind === "work"
        ? work(q.target.value, q.target.value === "W1" ? ["W2", "W3"] : [])
        : {
            results:
              q.kind === "batch"
                ? q.ids.map((id) => work(id, id === "W2" ? ["W4"] : []))
                : [],
          },
    );
    await f.session.load();
    await f.session.expand("W2", "references");
    await f.session.expand("W3", "references");
    f.requests.splice(0);
    await f.session.refreshBase((id) => id === "W2");
    assert.equal(f.session.state.phase, "ready");
    assert.isEmpty(
      f.requests.filter((q) => q.kind === "work" && q.target.value !== "W1"),
    );
    assert.deepEqual(
      f.session.state.expansions.map((branch) => [branch.source, branch.phase]),
      [
        ["W2", "idle"],
        ["W3", "ready"],
      ],
    );
    assert.include(
      f.graph().nodes.map((n) => n.id),
      "W4",
      "what was accepted stands until then",
    );
    f.requests.splice(0);
    await f.session.expand("W2", "references");
    assert.isTrue(
      f.requests.some((q) => q.kind === "work" && q.target.value === "W2"),
      "past the cache",
    );
    await f.service.dispose();
  });
});
