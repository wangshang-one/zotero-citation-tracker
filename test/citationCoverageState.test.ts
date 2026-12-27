import { assert } from "chai";
import {
  getCitationAvailability,
  getCitationCoverageRecord,
  immediateCoverageReason,
  isCitationCoverageAvailable,
  isValidCoverageDoi,
  recordCitationCoverageSuccess,
  recordCitationCoverageUnavailable,
  shouldSkipAutomaticCitationCheck,
} from "../src/modules/citationCoverageState";
import { cleanupRuntime, startEmptyStore } from "./trackerStore/fixtures";

function item(doi: string, itemType = "journalArticle"): Zotero.Item {
  return {
    libraryID: 1,
    key: "ITEM0001",
    itemTypeID: itemType === "patent" ? 2 : 1,
    getField: () => doi,
  } as unknown as Zotero.Item;
}

describe("citation coverage state", function () {
  let previousItemTypes: typeof Zotero.ItemTypes;

  beforeEach(async function () {
    previousItemTypes = Zotero.ItemTypes;
    await startEmptyStore();
    (Zotero as { ItemTypes: typeof Zotero.ItemTypes }).ItemTypes = {
      getName: (id: number) => (id === 2 ? "patent" : "journalArticle"),
    } as typeof Zotero.ItemTypes;
  });

  afterEach(async function () {
    (Zotero as { ItemTypes: typeof Zotero.ItemTypes }).ItemTypes =
      previousItemTypes;
    await cleanupRuntime();
  });

  it("recognizes missing, invalid, and patent coverage boundaries", function () {
    assert.equal(immediateCoverageReason(item("")), "missing-doi");
    assert.equal(immediateCoverageReason(item("not-a-doi")), "invalid-doi");
    assert.equal(
      immediateCoverageReason(item("10.1000/patent", "patent")),
      "source-excludes-item-type",
    );
    assert.isTrue(isValidCoverageDoi("https://doi.org/10.1000/example"));
  });

  it("binds unavailable coverage to the current normalized DOI", async function () {
    const target = item("https://doi.org/10.1000/Example");
    await recordCitationCoverageUnavailable(
      target,
      "openalex-not-found",
      "2026-09-02T00:00:00.000Z",
    );
    assert.deepInclude(getCitationCoverageRecord(target)!, {
      identifier: "10.1000/example",
      status: "temporarily-unavailable",
      reason: "openalex-not-found",
      nextRecheckAt: "2026-10-02T00:00:00.000Z",
    });
    assert.isTrue(
      shouldSkipAutomaticCitationCheck(
        target,
        Date.parse("2026-09-15T00:00:00.000Z"),
      ),
    );
    assert.isFalse(
      shouldSkipAutomaticCitationCheck(
        target,
        Date.parse("2026-10-02T00:00:00.000Z"),
      ),
    );

    target.getField = () => "10.1000/changed";
    assert.isUndefined(getCitationCoverageRecord(target));
  });

  it("stores a canonical OpenAlex work ID after coverage succeeds", async function () {
    const target = item("10.1000/example");
    await recordCitationCoverageSuccess(
      target,
      "https://openalex.org/W123456",
      "2026-09-02T00:00:00.000Z",
    );

    assert.deepInclude(getCitationCoverageRecord(target)!, {
      status: "supported",
      seedOpenAlexId: "W123456",
    });
    assert.deepEqual(getCitationAvailability(target), {
      kind: "available",
      doi: "10.1000/example",
      seedOpenAlexId: "W123456",
    });
  });

  it("does not rewrite an unchanged DOI-to-OpenAlex resolution", async function () {
    const target = item("10.1000/example");
    await recordCitationCoverageSuccess(
      target,
      "W123456",
      "2026-09-02T00:00:00.000Z",
    );
    const first = getCitationCoverageRecord(target);
    assert.equal(first?.assessedAt, "2026-09-02T00:00:00.000Z");

    await recordCitationCoverageSuccess(
      target,
      "https://openalex.org/W123456",
      "2026-09-03T00:00:00.000Z",
    );

    assert.deepEqual(getCitationCoverageRecord(target), first);
  });

  it("keeps only currently checkable papers in normal Citation Center navigation", async function () {
    const target = item("10.1000/example");
    assert.isFalse(isCitationCoverageAvailable(target));

    await recordCitationCoverageSuccess(target, "W123456");
    assert.isTrue(isCitationCoverageAvailable(target));

    await recordCitationCoverageUnavailable(
      target,
      "openalex-not-found",
      "2026-09-02T00:00:00.000Z",
    );
    assert.deepInclude(getCitationAvailability(target), {
      kind: "not-found",
      doi: "10.1000/example",
    });
    assert.isFalse(isCitationCoverageAvailable(target));
    assert.isFalse(isCitationCoverageAvailable(item("")));
    assert.isFalse(
      isCitationCoverageAvailable(item("10.1000/patent", "patent")),
    );

    target.getField = () => "10.1000/corrected";
    assert.isFalse(isCitationCoverageAvailable(target));
  });
});
