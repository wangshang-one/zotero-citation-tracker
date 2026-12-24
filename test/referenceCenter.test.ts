import { assert } from "chai";
import {
  ReferenceCenterModel,
  referenceRows,
  referenceWorkDoi,
  remoteReferenceSource,
  visibleReferenceRows,
  type ReferenceLocalSource,
} from "../src/modules/referenceCenterModel";
import { RelationshipService } from "../src/modules/relationshipService";
import { OpenAlexRelationshipReader } from "../src/modules/openAlexRelationships";
import type { RelationshipQuery } from "../src/modules/relationshipData";
import { parseRelationshipWork } from "../src/modules/relationshipData";
import type { LocalCitationLibraryIndex } from "../src/modules/citationLibrary";

const source = (key: string, doi = `10.1234/${key}`): ReferenceLocalSource => ({
  key,
  doi,
  itemID: 1,
  itemKey: key,
  libraryID: 1,
  title: `Paper ${key}`,
  available: true,
});
function fixture(read?: (query: RelationshipQuery) => Promise<unknown>) {
  const requests: RelationshipQuery[] = [];
  const service = new RelationshipService(
    new OpenAlexRelationshipReader(async (query) => {
      requests.push(query);
      if (read) return read(query);
      return query.kind === "work"
        ? {
            id: "W1",
            doi: query.target.value,
            referenced_works: ["W2", "W3", "W4", "W5"],
          }
        : {
            results: [
              {
                id: "W2",
                title: "Zeta",
                doi: "https://doi.org/10.1234/local",
                publication_date: "2020-01-01",
              },
              {
                id: "W3",
                title: "Alpha",
                doi: "https://doi.org/10.1234/absent",
                publication_date: "2025-01-01",
              },
              {
                id: "W4",
                title: "No DOI",
                authorships: [{ author: { display_name: "Ada" } }],
              },
            ],
          };
    }),
  );
  let changes = 0;
  const model = new ReferenceCenterModel(service, () => {
    changes++;
  });
  return { service, model, requests, changes: () => changes };
}
async function settle(model: ReferenceCenterModel) {
  await model.selected?.session?.load();
}

describe("Reference Center navigation and list semantics", function () {
  it("opens an external card's own references without a local handle or DOI", async function () {
    const f = fixture(async (query) =>
      query.kind === "work"
        ? { id: query.target.value, title: "Resolved B", referenced_works: [] }
        : { results: [] },
    );
    const remote = remoteReferenceSource({ id: "https://openalex.org/W7" })!;
    f.model.open([source("a", ""), remote], remote.key);
    await settle(f.model);
    assert.equal(f.model.selected?.source.kind, "remote");
    assert.equal(f.model.selected?.source.title, "Resolved B");
    assert.equal(f.model.selected?.session?.state.target.identity.value, "W7");
    assert.isUndefined(f.model.entries.get("a")?.session);
    f.model.close();
    await f.service.dispose();
  });

  it("falls back to a valid DOI for external entry without accepting malformed identifiers", function () {
    assert.isUndefined(
      remoteReferenceSource({ id: "javascript:bad", doi: "unknown" }),
    );
    assert.deepEqual(
      remoteReferenceSource({ doi: "https://doi.org/10.1234/ABC" })?.identity,
      { kind: "doi", value: "10.1234/abc" },
    );
  });

  it("does not invalidate a confirmed remote ID when a later entry omits its enriched DOI", async function () {
    const f = fixture(async () => ({
      id: "W7",
      doi: "10.1234/remote",
      title: "Remote",
      referenced_works: [],
    }));
    const remote = remoteReferenceSource({ id: "W7" })!;
    f.model.open([remote]);
    await settle(f.model);
    const requests = f.requests.length;
    f.model.open([remote]);
    await settle(f.model);
    assert.isFalse(f.model.selected!.stale);
    assert.equal(f.model.selected!.source.doi, "10.1234/remote");
    assert.equal(f.requests.length, requests);
    f.model.close();
    await f.service.dispose();
  });

  it("keeps a new target navigable when retained-data admission cannot create its session", async function () {
    const service = new RelationshipService(undefined, 1);
    const model = new ReferenceCenterModel(service, () => undefined);
    assert.doesNotThrow(() => model.open([source("a")]));
    assert.equal(model.selected?.source.key, "a");
    assert.isDefined(model.selected?.error);
    assert.isUndefined(model.selected?.session);
    model.close();
    await service.dispose();
  });

  it("does not treat malformed source DOI metadata as a confirmed local absence", function () {
    assert.equal(
      referenceWorkDoi(
        parseRelationshipWork({ id: "W2", doi: "not-a-doi" }, "metadata"),
      ),
      "",
    );
    assert.equal(
      referenceWorkDoi(
        parseRelationshipWork(
          { id: "W2", doi: "https://doi.org/10.1234/ABC" },
          "metadata",
        ),
      ),
      "10.1234/abc",
    );
  });

  it("loads only the selected source and lists opened papers newest first", async function () {
    const f = fixture();
    f.model.open([source("a"), source("b")]);
    await settle(f.model);
    assert.isUndefined(f.model.entries.get("b")?.session);
    assert.equal(f.model.selectedKey, "a");
    assert.lengthOf(
      f.requests.filter((query) => query.kind === "work"),
      1,
    );
    assert.deepEqual(
      f.model.visibleEntries.map((entry) => entry.source.key),
      ["b", "a"],
    );
    f.model.open([source("a")]);
    assert.deepEqual(
      f.model.visibleEntries.map((entry) => entry.source.key),
      ["b", "a"],
      "reopening keeps a stable navigator position",
    );
    f.model.close();
    await f.service.dispose();
  });

  it("coalesces pending window targets without briefly reading the old first target", async function () {
    const f = fixture();
    f.model.open([source("a"), source("b")], "b");
    await settle(f.model);
    assert.equal(f.model.selectedKey, "b");
    assert.isUndefined(f.model.entries.get("a")?.session);
    assert.deepEqual(f.requests[0], {
      kind: "work",
      target: { kind: "doi", value: "10.1234/b" },
      profile: "references",
    });
    f.model.close();
    await f.service.dispose();
  });

  it("preserves per-paper reading settings and never auto-retries a retained partial list", async function () {
    const f = fixture();
    f.model.open([source("a"), source("b")]);
    await settle(f.model);
    f.model.selected!.session!.setView({
      search: "Ada",
      filter: "unknown",
      sort: "title",
      readingAnchor: "W4",
    });
    f.model.selected!.limit = 300;
    f.model.select("b");
    await settle(f.model);
    const count = f.requests.length;
    f.model.select("a");
    await settle(f.model);
    assert.lengthOf(f.requests, count);
    assert.equal(f.model.selected?.limit, 300);
    assert.deepEqual(f.model.selected?.session?.state.view, {
      search: "Ada",
      filter: "unknown",
      sort: "title",
      readingAnchor: "W4",
    });
    assert.equal(f.model.selected?.session?.state.phase, "partial");
    f.model.close();
    await f.service.dispose();
  });

  it("keeps placeholders in source membership and separates unknown from confirmed local absence", async function () {
    const f = fixture();
    f.model.open([source("a")]);
    await settle(f.model);
    const index: LocalCitationLibraryIndex = new Map([
      [
        "10.1234/local",
        [
          {
            itemID: 9,
            itemKey: "X",
            doi: "10.1234/local",
            collectionIDs: [],
            collectionPaths: [],
            libraryID: 8,
            libraryName: "Other library",
          },
        ],
      ],
    ]);
    const rows = referenceRows(f.model.selected!, index);
    assert.deepEqual(
      rows.map((row) => [row.id, row.membership]),
      [
        ["W2", "local"],
        ["W3", "absent"],
        ["W4", "unknown"],
        ["W5", "unknown"],
      ],
    );
    assert.isUndefined(rows[3].work);
    assert.isTrue(
      referenceRows(f.model.selected!).every(
        (row) => row.membership === "unknown",
      ),
    );
    const view = f.model.selected!.session!.state.view;
    assert.deepEqual(
      visibleReferenceRows(rows, view).map((row) => row.id),
      ["W3", "W2", "W4", "W5"],
    );
    assert.deepEqual(
      visibleReferenceRows(rows, {
        ...view,
        filter: "unknown",
        search: "Ada",
      }).map((row) => row.id),
      ["W4"],
    );
    const reads = f.requests.length;
    referenceRows(f.model.selected!, new Map());
    assert.lengthOf(f.requests, reads);
    f.model.close();
    await f.service.dispose();
  });

  it("retains the old DOI snapshot and requires explicit reload after local identity changes", async function () {
    const f = fixture();
    f.model.open([source("a")]);
    await settle(f.model);
    const before = f.model.selected!.session!.state.source;
    f.model.update(source("a", "10.1234/replacement"));
    const reads = f.requests.length;
    f.model.select("a");
    await f.model.resume();
    assert.lengthOf(f.requests, reads);
    assert.isTrue(f.model.selected!.stale);
    assert.strictEqual(f.model.selected!.session!.state.source, before);
    await f.model.refresh();
    assert.isFalse(f.model.selected!.stale);
    assert.equal(
      f.model.selected!.session!.state.target.identityRevision,
      "10.1234/replacement",
    );
    f.model.close();
    await f.service.dispose();
  });

  it("keeps DOI-less local sources without any remote request and supports explicit resolution later", async function () {
    const f = fixture();
    f.model.open([source("a", "")]);
    const beforeResolution = f.model.selected!.session;
    assert.isUndefined(beforeResolution);
    assert.isEmpty(f.requests);
    f.model.update(source("a"));
    assert.isEmpty(f.requests);
    await f.model.refresh();
    assert.isFalse(f.model.selected!.stale);
    assert.isDefined(f.model.selected!.session?.state.source);
    f.model.close();
    await f.service.dispose();
  });

  it("blocks remote continuation when the local source is removed or its DOI cleared", async function () {
    const f = fixture();
    f.model.open([source("a")]);
    await settle(f.model);
    f.model.update({ ...source("a"), available: false });
    const count = f.requests.length;
    await f.model.refresh();
    await f.model.resume();
    assert.lengthOf(f.requests, count);
    assert.isDefined(f.model.selected!.session!.state.source);
    f.model.update(source("a", ""));
    assert.isTrue(f.model.selected!.stale);
    await f.model.refresh();
    await f.model.resume();
    assert.lengthOf(f.requests, count);
    f.model.close();
    await f.service.dispose();
  });

  it("ignores late transport results after target switching and after window closure", async function () {
    let finish!: (value: unknown) => void;
    let started!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      started = resolve;
    });
    const deferred = new Promise<unknown>((resolve) => {
      finish = resolve;
    });
    const f = fixture(async () => {
      started();
      return deferred;
    });
    f.model.open([source("a"), source("b", "")]);
    const old = f.model.selected!.session!;
    await startedPromise;
    f.model.select("b");
    assert.equal(old.state.phase, "paused");
    f.model.close();
    const changes = f.changes();
    finish({ id: "W1", doi: "10.1234/a", referenced_works: [] });
    await f.service.dispose();
    await Promise.resolve();
    assert.equal(f.changes(), changes);
    assert.equal(old.state.phase, "disposed");
    assert.isUndefined(old.state.source);
  });

  it("pauses a running read from the model and continues it from the unresolved remainder", async function () {
    let releaseBatch!: () => void;
    let batchStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      batchStarted = resolve;
    });
    const held = new Promise<void>((resolve) => {
      releaseBatch = resolve;
    });
    let batches = 0;
    const f = fixture(async (query) => {
      if (query.kind === "work")
        return {
          id: "W1",
          doi: query.target.value,
          referenced_works: ["W2", "W3"],
        };
      if (query.kind !== "batch") return { results: [] };
      batches++;
      if (batches === 1) {
        batchStarted();
        await held;
      }
      return {
        results: query.ids.map((id) => ({
          id,
          title: id,
          publication_date: "2020-01-01",
        })),
      };
    });
    f.model.open([source("a")]);
    const session = f.model.selected!.session!;
    await started;
    assert.equal(session.state.phase, "loading");
    assert.lengthOf(session.state.pendingIds, 2);
    f.model.pause();
    assert.equal(session.state.phase, "paused");
    assert.lengthOf(session.state.pendingIds, 2);
    releaseBatch();
    await Promise.resolve();
    await Promise.resolve();
    // The stale batch reply belongs to the cancelled run.
    assert.equal(session.state.phase, "paused");
    assert.lengthOf(session.state.works, 0);
    await f.model.resume();
    assert.equal(session.state.phase, "ready");
    assert.lengthOf(session.state.works, 2);
    assert.lengthOf(session.state.pendingIds, 0);
    f.model.close();
    await f.service.dispose();
  });
});
