import { assert } from "chai";
import { assertRejects } from "./assertRejects";

describe("rejection assertion controls", function () {
  it("fails when the operation resolves", async function () {
    let failure: unknown;
    try {
      await assertRejects(async () => undefined);
    } catch (error) {
      failure = error;
    }
    assert.instanceOf(failure, Error);
    assert.include(String(failure), "Expected operation to reject");
  });

  it("returns the original rejection including undefined", async function () {
    const expected = new Error("expected");
    assert.strictEqual(
      await assertRejects(async () => {
        throw expected;
      }),
      expected,
    );
    assert.isUndefined(
      await assertRejects(async () => {
        throw undefined;
      }),
    );
  });
});
