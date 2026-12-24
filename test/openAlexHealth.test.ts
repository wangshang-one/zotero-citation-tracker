import { assert } from "chai";
import { openAlexHealthRetryDelayMs } from "../src/modules/openAlexHealth";

describe("OpenAlex health scheduling", function () {
  it("uses bounded backoff for transient failures", function () {
    assert.equal(openAlexHealthRetryDelayMs("network", 1), 15 * 60 * 1000);
    assert.equal(openAlexHealthRetryDelayMs("server", 2), 60 * 60 * 1000);
    assert.equal(openAlexHealthRetryDelayMs("network", 8), 24 * 60 * 60 * 1000);
  });

  it("honors OpenAlex Retry-After for quota limits", function () {
    assert.equal(openAlexHealthRetryDelayMs("rate-limit", 1, 42_000), 42_000);
  });

  it("does not automatically retry permanent configuration failures", function () {
    assert.isUndefined(openAlexHealthRetryDelayMs("authentication", 1));
    assert.isUndefined(openAlexHealthRetryDelayMs("response", 1));
  });
});
