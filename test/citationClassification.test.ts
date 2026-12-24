import { assert } from "chai";
import { createCitationTemporalClassifier } from "../src/modules/citationClassification";
import type { CitationCheckResult } from "../src/modules/citationState";

function result(
  overrides: Partial<CitationCheckResult> = {},
): CitationCheckResult {
  return {
    baselineCreated: false,
    newWorkIds: [],
    unreadWorkIds: [],
    initializedAt: "2026-08-30T00:00:00.000Z",
    lastCheckedAt: "2026-08-31T00:00:00.000Z",
    ...overrides,
  };
}

describe("citation temporal classification", function () {
  it("keeps baseline, newly discovered, unread, and known states distinct", function () {
    assert.equal(
      createCitationTemporalClassifier(result({ baselineCreated: true }))(
        "https://openalex.org/W1",
      ),
      "baseline",
    );
    assert.equal(
      createCitationTemporalClassifier(
        result({ newWorkIds: ["W1"], unreadWorkIds: ["W1"] }),
      )("https://openalex.org/W1"),
      "new",
    );
    assert.equal(
      createCitationTemporalClassifier(result({ unreadWorkIds: ["w1"] }))(
        "https://openalex.org/W1",
      ),
      "unread",
    );
    assert.equal(
      createCitationTemporalClassifier(result())("https://openalex.org/W1"),
      "known",
    );
  });

  it("prepares large mixed-ID snapshots and refreshes the lookup after a read-state change", function () {
    const ids = Array.from({ length: 5000 }, (_, index) => `W${index + 1}`);
    const check = result({
      newWorkIds: ids.slice(0, 2500),
      unreadWorkIds: ids.map(
        (id) => `https://openalex.org/${id.toLowerCase()}`,
      ),
    });
    const timer = Zotero.getMainWindow().performance;
    if (!timer) throw new Error("Classification performance timer unavailable");
    const samplesMs: number[] = [];
    for (let i = 0; i < 5; i++) {
      const start = timer.now();
      const classify = createCitationTemporalClassifier(check);
      const statuses = ids.map(classify);
      samplesMs.push(Number((timer.now() - start).toFixed(2)));
      assert.equal(statuses.filter((status) => status === "new").length, 2500);
      assert.equal(
        statuses.filter((status) => status === "unread").length,
        2500,
      );
      assert.equal(classify("W9999"), "known");
    }
    check.newWorkIds = [];
    check.unreadWorkIds = check.unreadWorkIds.slice(1);
    const updated = createCitationTemporalClassifier(check);
    assert.equal(updated("W1"), "known");
    assert.equal(updated("W2"), "unread");
    this.test!.title += ` metrics=${JSON.stringify({ works: ids.length, samplesMs })}`;
  });
});
