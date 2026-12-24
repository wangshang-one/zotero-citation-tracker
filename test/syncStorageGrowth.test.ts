import { SCENARIOS, assertGrowthScenario } from "./syncStorageGrowthFixture";

describe("sync storage growth fixtures v2", function () {
  this.timeout(30_000);

  it("measures the personal fixture without pruning baseline state", function () {
    assertGrowthScenario(SCENARIOS[0]);
  });

  it("measures the active fixture without pruning baseline state", function () {
    assertGrowthScenario(SCENARIOS[1]);
  });

  it("measures the high-growth fixture without pruning baseline state", function () {
    assertGrowthScenario(SCENARIOS[2]);
  });
});
