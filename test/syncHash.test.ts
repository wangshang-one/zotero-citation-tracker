import { assert } from "chai";
import { sha256Hex } from "../src/modules/syncHash";

describe("syncHash", function () {
  it("matches standard SHA-256 vectors", function () {
    assert.equal(
      sha256Hex(""),
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    assert.equal(
      sha256Hex("abc"),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    assert.equal(
      sha256Hex("Citation Tracker 同步"),
      "485a444ab01ea3b07dc5c2e677d6dcb3c906170ae3673439ba6aa47fc2ba8263",
    );
  });
});
