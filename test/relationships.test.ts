import { assert } from "chai";
import { OpenAlexRelationshipReader } from "../src/modules/openAlexRelationships";
import {
  OpenAlexRequestCancelledError,
  classifyOpenAlexError,
} from "../src/modules/openalex";
import {
  parseRelationshipWork,
  parseRelationshipBatch,
  parseRelationshipPage,
  relationshipQueryUrl,
  relationshipWorkId,
  RelationshipResponseError,
  type RelationshipQuery,
} from "../src/modules/relationshipData";

async function rejected(
  operation: Promise<unknown>,
  errorType: new () => Error = Error,
) {
  let caught: unknown;
  try {
    await operation;
  } catch (error) {
    caught = error;
  }
  assert.instanceOf(caught, errorType);
}

describe("Relationship reads", function () {
  it("uses the existing response-error presentation for malformed source facts", function () {
    assert.equal(
      classifyOpenAlexError(new RelationshipResponseError()).kind,
      "response",
    );
  });

  it("distinguishes a known empty list from unavailable and unrequested references", function () {
    const work = { id: "https://openalex.org/W1", referenced_works: [] };
    assert.deepEqual(parseRelationshipWork(work, "references").references, {
      status: "complete",
      ids: [],
    });
    assert.deepEqual(
      parseRelationshipWork({ id: "W1" }, "references").references,
      { status: "unavailable" },
    );
    assert.deepEqual(
      parseRelationshipWork({ id: "W1", referenced_works: null }, "references")
        .references,
      { status: "unavailable" },
    );
    assert.deepEqual(parseRelationshipWork(work, "metadata").references, {
      status: "not-requested",
    });
  });

  it("normalizes relation identity without accepting arbitrary URL tails", function () {
    assert.equal(relationshipWorkId(" https://openalex.org/w12 "), "W12");
    for (const id of ["https://other.test/W12", "W12?x=1", "W12/", "A12", ""])
      assert.throws(() => relationshipWorkId(id));
    assert.deepEqual(
      parseRelationshipWork(
        { id: "W1", referenced_works: ["w2", "https://openalex.org/W2", "W3"] },
        "references",
      ).references,
      { status: "complete", ids: ["W2", "W3"] },
    );
  });

  it("rejects malformed references rather than returning a false complete subset", function () {
    for (const referenced_works of ["W2", ["W2", null], ["W2", "invalid"]]) {
      assert.throws(
        () =>
          parseRelationshipWork({ id: "W1", referenced_works }, "references"),
        RelationshipResponseError,
      );
    }
  });

  it("copies and freezes facts without retaining mutable source objects", function () {
    const raw = {
      id: "W1",
      referenced_works: ["W2"],
      authorships: [{ author: { display_name: "Example" } }],
      primary_location: {
        source: { display_name: "Journal" },
        landing_page_url: "https://example.org/article",
        pdf_url: null,
      },
    };
    const work = parseRelationshipWork(raw, "references");
    raw.referenced_works.push("W3");
    raw.authorships[0].author.display_name = "Changed";
    assert.deepEqual(work.authors, ["Example"]);
    assert.equal(work.venue, "Journal");
    assert.isTrue(Object.isFrozen(work));
    assert.isTrue(Object.isFrozen(work.authors));
    assert.isTrue(Object.isFrozen(work.references));
    assert.deepEqual(work.references, { status: "complete", ids: ["W2"] });
    if (work.references.status === "complete")
      assert.isTrue(Object.isFrozen(work.references.ids));
  });

  it("retains missing batch IDs and restores the requested order", function () {
    const batch = parseRelationshipBatch(
      { results: [{ id: "W3" }, { id: "W1" }] },
      ["W1", "W2", "W3", "w1"],
      "metadata",
    );
    assert.deepEqual(
      batch.works.map((work) => work.id),
      ["W1", "W3"],
    );
    assert.deepEqual(batch.missingIds, ["W2"]);
    assert.isTrue(Object.isFrozen(batch.missingIds));
  });

  it("rejects foreign and duplicate response IDs instead of silently merging", function () {
    for (const results of [
      [{ id: "W9" }],
      [{ id: "W1" }, { id: "w1" }],
      [null],
    ]) {
      assert.throws(
        () => parseRelationshipBatch({ results }, ["W1"], "metadata"),
        RelationshipResponseError,
      );
    }
  });

  it("selects references only on explicit request and encodes DOI/cursor components", function () {
    const url = relationshipQueryUrl({
      kind: "work",
      target: { kind: "doi", value: "https://doi.org/10.1000/ABC?x&y" },
      profile: "metadata",
    });
    assert.include(url, "doi:10.1000%2Fabc%3Fx%26y");
    assert.notInclude(url, "referenced_works");
    const reference = relationshipQueryUrl({
      kind: "work",
      target: { kind: "id", value: "W1" },
      profile: "references",
    });
    assert.include(reference, "referenced_works");
    const page = relationshipQueryUrl({
      kind: "citing",
      id: "W1",
      cursor: "x+/=",
      profile: "metadata",
    });
    assert.include(page, "cursor=x%2B%2F%3D");
  });

  it("validates page shape and no-progress cursors without guessing completeness", function () {
    assert.deepEqual(
      parseRelationshipPage(
        { meta: { count: 0, next_cursor: null }, results: [] },
        "*",
        "metadata",
      ),
      { works: [], total: 0, nextCursor: null },
    );
    for (const meta of [
      { count: 1 },
      { count: -1, next_cursor: null },
      { count: 1, next_cursor: "*" },
      { count: 1, next_cursor: "" },
    ])
      assert.throws(
        () =>
          parseRelationshipPage(
            { meta, results: [{ id: "W2" }] },
            "*",
            "metadata",
          ),
        RelationshipResponseError,
      );
    assert.throws(
      () =>
        parseRelationshipPage(
          { meta: { count: 1, next_cursor: "next" }, results: [] },
          "*",
          "metadata",
        ),
      RelationshipResponseError,
    );
  });

  it("reads only the requested singleton; a reference list does not recursively fetch metadata", async function () {
    const requests: RelationshipQuery[] = [];
    const reader = new OpenAlexRelationshipReader(
      async (query) => {
        requests.push(query);
        return { id: "W1", referenced_works: ["W2", "W3"] };
      },
      () => 123,
    );
    const snapshot = await reader.getWork(
      { kind: "id", value: "W1" },
      "references",
    );
    assert.lengthOf(requests, 1);
    assert.equal(snapshot.retrievedAt, 123);
    assert.equal(snapshot.revision, 1);
    assert.isTrue(Object.isFrozen(snapshot));
  });

  it("makes one citing-page request and leaves continuation to the session", async function () {
    let calls = 0;
    const reader = new OpenAlexRelationshipReader(async () => {
      calls++;
      return {
        meta: { count: 200, next_cursor: "next" },
        results: [{ id: "W2" }],
      };
    });
    const page = await reader.getCitingPage("W1");
    assert.equal(calls, 1);
    assert.equal(page.value.nextCursor, "next");
    assert.equal(page.value.total, 200);
  });

  it("rejects oversized batches before transport and needs no request for an empty batch", async function () {
    let calls = 0;
    const reader = new OpenAlexRelationshipReader(async () => {
      calls++;
      return {};
    });
    await rejected(
      reader.getWorksBatch(Array.from({ length: 101 }, (_, i) => `W${i + 1}`)),
    );
    const empty = await reader.getWorksBatch([]);
    assert.deepEqual(empty.value, { works: [], missingIds: [] });
    assert.equal(calls, 0);
  });

  it("rejects singleton identity mismatches including a conflicting DOI", async function () {
    const reader = new OpenAlexRelationshipReader(async () => ({
      id: "W2",
      doi: "https://doi.org/10.1000/other",
    }));
    await rejected(
      reader.getWork({ kind: "id", value: "W1" }, "metadata"),
      RelationshipResponseError,
    );
    await rejected(
      reader.getWork({ kind: "doi", value: "10.1000/requested" }, "metadata"),
      RelationshipResponseError,
    );
  });

  it("captures caller identity before an asynchronous response", async function () {
    const target = { kind: "id" as const, value: "W1" };
    const reader = new OpenAlexRelationshipReader(async () => {
      target.value = "W2";
      return { id: "W1" };
    });
    assert.equal((await reader.getWork(target, "metadata")).value.id, "W1");
  });

  it("cancels before admission and discards a late success after cancellation", async function () {
    let calls = 0;
    const controller = new AbortController();
    const reader = new OpenAlexRelationshipReader(async () => {
      calls++;
      controller.abort();
      return { id: "W1" };
    });
    await rejected(
      reader.getWork(
        { kind: "id", value: "W1" },
        "metadata",
        controller.signal,
      ),
      OpenAlexRequestCancelledError,
    );
    await rejected(
      reader.getWorksBatch([], "metadata", controller.signal),
      OpenAlexRequestCancelledError,
    );
    await rejected(
      reader.getCitingPage("W1", "*", "metadata", controller.signal),
      OpenAlexRequestCancelledError,
    );
    assert.equal(calls, 1);
  });

  it("keeps another caller's request independent when one is cancelled", async function () {
    const first = new AbortController(),
      second = new AbortController();
    const reader = new OpenAlexRelationshipReader(async (_query, signal) => {
      if (signal === first.signal) first.abort();
      return { id: "W1" };
    });
    const results = await Promise.allSettled([
      reader.getWork({ kind: "id", value: "W1" }, "metadata", first.signal),
      reader.getWork({ kind: "id", value: "W1" }, "metadata", second.signal),
    ]);
    assert.equal(results[0].status, "rejected");
    assert.equal(results[1].status, "fulfilled");
    assert.isFalse(second.signal.aborted);
  });
});
