import { assert } from "chai";
import { classifySyncSize, utf8ByteLength } from "../src/modules/syncMetrics";

describe("sync size metrics", function () {
  it("classifies the soft, critical, and blocked boundaries", function () {
    assert.equal(classifySyncSize(69, 100).pressure, "normal");
    assert.equal(classifySyncSize(70, 100).pressure, "warning");
    assert.equal(classifySyncSize(90, 100).pressure, "critical");
    assert.equal(classifySyncSize(101, 100).pressure, "blocked");
  });

  it("counts UTF-8 bytes rather than UTF-16 code units", function () {
    assert.equal(utf8ByteLength("Citation Tracker"), 16);
    assert.equal(utf8ByteLength("引文"), 6);
  });
});
