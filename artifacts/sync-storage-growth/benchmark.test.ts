import { assert } from "chai";
import { SCENARIOS, growthFixture } from "../../test/syncStorageGrowthFixture";
import { measureSyncBundleV2 } from "../../src/modules/syncMetricsV2";

describe("manual storage growth timing", function () {
  this.timeout(120000);

  it("reports repeated samples separately from correctness", function () {
    for (const scenario of SCENARIOS.slice(1)) {
      const { bundle, snapshot } = growthFixture(scenario);
      const samples = [];
      for (let i = 0; i < 3; i++) {
        const start = Date.now();
        const metrics = measureSyncBundleV2(bundle, snapshot);
        samples.push(Date.now() - start);
        assert.equal(metrics.works, scenario.papers * scenario.worksPerPaper);
      }
      Zotero.debug(
        JSON.stringify({
          scenario: scenario.name,
          samplesMs: samples,
          platform: Zotero.platform,
          version: Zotero.version,
        }),
      );
    }
  });
});
