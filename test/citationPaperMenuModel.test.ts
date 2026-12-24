import { assert } from "chai";
import { paperCitationMenuState } from "../src/modules/citationPaperMenuModel";

describe("citation paper menu model", function () {
  it("maps every monitoring source to its immediate and monitoring actions", function () {
    assert.deepEqual(paperCitationMenuState("none"), {
      immediateAction: "check",
      monitoringAction: "monitor",
    });
    assert.deepEqual(paperCitationMenuState("collection"), {
      immediateAction: "refresh",
      monitoringAction: "monitor-independent",
    });
    assert.deepEqual(paperCitationMenuState("direct"), {
      immediateAction: "refresh",
      monitoringAction: "stop",
    });
    assert.deepEqual(paperCitationMenuState("both"), {
      immediateAction: "refresh",
      monitoringAction: "stop-independent",
    });
  });
});
