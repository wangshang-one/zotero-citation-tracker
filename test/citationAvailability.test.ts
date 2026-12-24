import { assert } from "chai";
import {
  clearCitationCheckDiagnostic,
  getCitationCheckDiagnostic,
} from "../src/modules/citationCheckDiagnostics";
import {
  CitationCoverageUnavailableError,
  getCitationCoverageRecord,
  recordCitationCoverageUnavailable,
} from "../src/modules/citationCoverageState";
import {
  fetchItemCitationCheckData,
  recheckItemCitationAvailability,
  resolveItemOpenAlexIdentity,
} from "../src/modules/doi";
import { OpenAlexRequestError } from "../src/modules/openalex";
import { clearPref, getPref, setPref } from "../src/utils/prefs";

function item(): Zotero.Item {
  return {
    libraryID: 1,
    key: "ITEM0001",
    itemTypeID: 1,
    getField: () => "10.1000/example",
    getDisplayTitle: () => "Example paper",
  } as unknown as Zotero.Item;
}

describe("citation availability recheck", function () {
  let previousCoverage: string | undefined;
  let previousDiagnostics: string | undefined;
  let previousItemTypes: typeof Zotero.ItemTypes;

  beforeEach(function () {
    previousCoverage = getPref("citationCoverageState") || undefined;
    previousDiagnostics = getPref("citationCheckDiagnostics") || undefined;
    clearPref("citationCoverageState");
    clearPref("citationCheckDiagnostics");
    previousItemTypes = Zotero.ItemTypes;
    (Zotero as { ItemTypes: typeof Zotero.ItemTypes }).ItemTypes = {
      getName: () => "journalArticle",
    } as unknown as typeof Zotero.ItemTypes;
  });

  afterEach(function () {
    clearCitationCheckDiagnostic({ libraryID: 1, key: "ITEM0001" });
    (Zotero as { ItemTypes: typeof Zotero.ItemTypes }).ItemTypes =
      previousItemTypes;
    if (previousCoverage === undefined) clearPref("citationCoverageState");
    else setPref("citationCoverageState", previousCoverage);
    if (previousDiagnostics === undefined)
      clearPref("citationCheckDiagnostics");
    else setPref("citationCheckDiagnostics", previousDiagnostics);
  });

  it("marks a DOI recognized by OpenAlex as available without fetching citations", async function () {
    const target = item();
    let requestedDoi = "";
    const result = await recheckItemCitationAvailability(
      target,
      async (doi) => {
        requestedDoi = doi;
        return {
          id: "https://openalex.org/W123456",
          cited_by_count: 7,
        };
      },
    );

    assert.equal(requestedDoi, "10.1000/example");
    assert.deepEqual(result, {
      kind: "available",
      doi: "10.1000/example",
      seedOpenAlexId: "W123456",
    });
    assert.equal(getCitationCoverageRecord(target)?.status, "supported");
    assert.isUndefined(getCitationCheckDiagnostic(target));
  });

  it("keeps a DOI absent from OpenAlex unavailable", async function () {
    const target = item();
    const result = await recheckItemCitationAvailability(target, async () => {
      throw new OpenAlexRequestError("not-found", 404);
    });

    assert.deepEqual(result, {
      kind: "unavailable",
      doi: "10.1000/example",
      reason: "openalex-not-found",
    });
    assert.deepInclude(getCitationCoverageRecord(target)!, {
      status: "temporarily-unavailable",
      reason: "openalex-not-found",
    });
    assert.isUndefined(getCitationCheckDiagnostic(target));
  });

  it("keeps the previous coverage conclusion when the recheck cannot reach OpenAlex", async function () {
    const target = item();
    await recordCitationCoverageUnavailable(
      target,
      "openalex-not-found",
      "2026-09-02T00:00:00.000Z",
    );
    let rejected = false;
    try {
      await recheckItemCitationAvailability(target, async () => {
        throw Object.assign(new Error("offline"), { status: 0 });
      });
    } catch {
      rejected = true;
    }

    assert.isTrue(rejected);
    assert.equal(
      getCitationCoverageRecord(target)?.reason,
      "openalex-not-found",
    );
    assert.deepInclude(getCitationCheckDiagnostic(target)!, {
      lastStatus: "failed",
      lastErrorKind: "network",
    });
  });

  it("reuses a current DOI resolution without another OpenAlex identity request", async function () {
    const target = item();
    await resolveItemOpenAlexIdentity(target, {
      lookup: async () => ({ id: "W123456", cited_by_count: 7 }),
    });
    let requests = 0;

    const resolved = await resolveItemOpenAlexIdentity(target, {
      lookup: async () => {
        requests += 1;
        return { id: "W999999", cited_by_count: 8 };
      },
    });

    assert.equal(requests, 0);
    assert.deepEqual(resolved, {
      doi: "10.1000/example",
      seedOpenAlexId: "W123456",
    });
  });

  it("does not turn a citing-list 404 into unavailable coverage", async function () {
    const target = item();
    await resolveItemOpenAlexIdentity(target, {
      lookup: async () => ({ id: "W123456", cited_by_count: 7 }),
    });

    let rejected = false;
    try {
      await fetchItemCitationCheckData(target, undefined, undefined, {
        getOpenAlexWorkByDoi: async () => ({
          id: "W123456",
          cited_by_count: 7,
        }),
        getCitingWorks: async () => {
          throw new OpenAlexRequestError("not-found", 404);
        },
      });
    } catch {
      rejected = true;
    }

    assert.isTrue(rejected);
    assert.deepInclude(getCitationCoverageRecord(target)!, {
      status: "supported",
      seedOpenAlexId: "W123456",
    });
    assert.deepInclude(getCitationCheckDiagnostic(target)!, {
      lastStatus: "failed",
      lastErrorKind: "not-found",
    });
  });

  it("recovers once when a cached OpenAlex work ID has been replaced", async function () {
    const target = item();
    await resolveItemOpenAlexIdentity(target, {
      lookup: async () => ({ id: "W123456", cited_by_count: 7 }),
    });
    const requestedIds: string[] = [];
    let identityRequests = 0;

    const fetched = await fetchItemCitationCheckData(
      target,
      undefined,
      undefined,
      {
        getOpenAlexWorkByDoi: async () => {
          identityRequests += 1;
          return { id: "W999999", cited_by_count: 8 };
        },
        getCitingWorks: async (seedOpenAlexId) => {
          requestedIds.push(seedOpenAlexId);
          if (seedOpenAlexId === "W123456") {
            throw new OpenAlexRequestError("not-found", 404);
          }
          return { meta: { count: 0 }, results: [] };
        },
      },
    );

    assert.equal(identityRequests, 1, "should re-resolve the DOI exactly once");
    assert.equal(
      requestedIds.join(","),
      "W123456,W999999",
      "should retry the citing request with the replacement work ID",
    );
    assert.equal(
      fetched.seedOpenAlexId,
      "W999999",
      "should return the replacement work ID",
    );
    assert.equal(
      getCitationCoverageRecord(target)?.seedOpenAlexId,
      "W999999",
      "should persist the replacement work ID",
    );
  });

  it("marks coverage unavailable when a stale cached ID no longer resolves by DOI", async function () {
    const target = item();
    await resolveItemOpenAlexIdentity(target, {
      lookup: async () => ({ id: "W123456", cited_by_count: 7 }),
    });

    let unavailable = false;
    try {
      await fetchItemCitationCheckData(target, undefined, undefined, {
        getOpenAlexWorkByDoi: async () => {
          throw new OpenAlexRequestError("not-found", 404);
        },
        getCitingWorks: async () => {
          throw new OpenAlexRequestError("not-found", 404);
        },
      });
    } catch (error) {
      unavailable = error instanceof CitationCoverageUnavailableError;
    }

    assert.isTrue(unavailable);
    assert.deepInclude(getCitationCoverageRecord(target)!, {
      status: "temporarily-unavailable",
      reason: "openalex-not-found",
    });
    assert.isUndefined(getCitationCheckDiagnostic(target));
  });

  it("honors a current negative resolution unless availability is explicitly rechecked", async function () {
    const target = item();
    await recordCitationCoverageUnavailable(
      target,
      "openalex-not-found",
      "2026-09-02T00:00:00.000Z",
    );
    let requests = 0;

    let unavailable = false;
    try {
      await resolveItemOpenAlexIdentity(target, {
        now: Date.parse("2026-09-03T00:00:00.000Z"),
        lookup: async () => {
          requests += 1;
          return { id: "W123456", cited_by_count: 7 };
        },
      });
    } catch {
      unavailable = true;
    }

    assert.isTrue(unavailable);
    assert.equal(requests, 0);
    const resolved = await resolveItemOpenAlexIdentity(target, {
      force: true,
      lookup: async () => {
        requests += 1;
        return { id: "W123456", cited_by_count: 7 };
      },
    });
    assert.equal(requests, 1);
    assert.equal(resolved.seedOpenAlexId, "W123456");
  });
});
