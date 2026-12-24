import { assert } from "chai";
export async function assertRejects(
  operation: () => Promise<unknown>,
): Promise<unknown> {
  let rejected = false;
  let failure: unknown;
  try {
    await operation();
  } catch (error) {
    rejected = true;
    failure = error;
  }
  assert.isTrue(rejected, "Expected operation to reject");
  return failure;
}
