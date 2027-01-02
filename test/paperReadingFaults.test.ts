import { assert } from "chai";
import type {
  GuideAnswer,
  PagesAnswer,
  PapersAnswer,
  TakenAnswer,
} from "../src/modules/paperData/serviceContract";
import {
  call,
  cleanupService,
  draft,
  pageRequest,
  serviceFixture,
  tool,
  unavailable,
} from "./paperServiceFixtures";
import { now } from "./paperDataFixtures";

/** Seen in the first trial of `PAPER_READING_DESIGN.md` (2027-01-02). */
describe("Paper MCP: what misled a reader", function () {
  this.timeout(120_000);

  afterEach(cleanupService);

  it("gives the pages that are there and their number when more are asked for", async function () {
    const f = await serviceFixture();
    const count = now().pages[0].pages.length;
    const whole = Array.from({ length: count }, (_, index) => index + 1);
    const pages = async (...asked: number[]) =>
      tool<PagesAnswer>(await f.send(pageRequest(undefined, undefined, asked)));

    const exact = await pages(...whole);
    assert.equal(exact.count, count);
    assert.deepEqual(
      exact.pages.map(({ page }) => page),
      whole,
    );
    assert.deepEqual(await pages(...whole, count + 1, count + 7), exact);
    assert.deepEqual(await pages(count + 1), { ...exact, pages: [] });
    // Nothing else is told of a file that the client may not have.
    const unknown = unavailable(await f.send(pageRequest("GGGG7777")));
    assert.equal(
      unavailable(
        await f.send(pageRequest("GGGG7777", undefined, [count + 1])),
      ),
      unknown,
    );
  });

  it("answers a submission with the ids that the list shows", async function () {
    const f = await serviceFixture();
    const { version } = tool<GuideAnswer>(
      await f.send(call("get_guide", { dataset: f.dataset })),
    );
    const input = draft(version);
    input.points.push({ ...input.points[0], name: "Another", why: "other" });
    const answer = tool<TakenAnswer>(
      await f.send(call("submit_readings", input)),
    );
    const { papers } = tool<PapersAnswer>(
      await f.send(call("list_papers", { dataset: f.dataset })),
    );
    const listed = papers.flatMap(({ results }) => results);
    assert.lengthOf(listed, 2);
    assert.deepEqual(
      answer.taken.map(({ result }) => result),
      input.points.map(
        ({ name }) => listed.find((one) => one.name === name)!.id,
      ),
    );
  });
});
