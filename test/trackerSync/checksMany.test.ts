/** C12, the longest case of `checks`: many papers are overdue on two computers. */
import { overdueOnTwoComputers, world } from "./checksCases";

describe("C12 OpenAlex checks across computers", function () {
  this.timeout(600_000);

  afterEach(async function () {
    await world.leave();
  });

  it("asks for 500 overdue on two computers with few duplicates", async function () {
    await overdueOnTwoComputers(500, 100);
  });
});
