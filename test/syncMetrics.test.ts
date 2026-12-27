import { assert } from "chai";
import { utf8ByteLength } from "../src/modules/syncMetrics";

describe("sync size metrics", function () {
  it("counts UTF-8 bytes rather than UTF-16 code units", function () {
    assert.equal(utf8ByteLength("Citation Tracker"), 16);
    assert.equal(utf8ByteLength("引文"), 6);
  });
});
