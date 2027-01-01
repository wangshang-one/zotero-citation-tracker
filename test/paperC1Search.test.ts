import { assert } from "chai";
import {
  missingOf,
  type Doubt,
  type SubmitAnswer,
} from "../src/modules/paperData/contract";
import { A, PDF, cleanup, logText } from "./paperDataFixtures";
import {
  absent,
  current,
  duration,
  input,
  laser,
  medium,
  mode,
  power,
  setup,
  taken,
  target,
} from "./paperC1Fixtures";

const unread: Doubt[] = [{ field: null, reason: "unread-pages" }];
const alreadyThere: SubmitAnswer = {
  kind: "refused",
  faults: [
    { point: null, addition: 0, field: duration, reason: "already-there" },
  ],
};

describe("C1 pages answered and evidence for additions", function () {
  this.timeout(30_000);

  afterEach(cleanup);

  for (const scenario of [
    "last blank",
    "first blank",
    "all blank",
    "null page",
    "unasked page",
  ] as const)
    it(`records one negative answer and retains the doubt with ${scenario}`, async function () {
      const f = await setup([power, duration]);
      const now = current();
      const [book] = now.pages;
      const [text] = book.pages;
      const blank = { label: null, blocks: [] };
      book.pages = {
        "last blank": [text, blank],
        "first blank": [blank, text],
        "all blank": [blank, blank],
        "null page": [text, null],
        "unasked page": [text, blank],
      }[scenario];
      const answered = scenario !== "unasked page";
      book.given = [true, answered];
      const point = laser();
      point.values = Object.fromEntries(
        [mode, medium, power, duration].map((field) => [field, absent]),
      );
      const [{ object, doubts }] = taken(
        await f.port.submit(input(f.dataset, { points: [point] }), now),
      ).readings;
      assert.deepEqual(doubts, unread);
      const { row } = await target(f.store, object);
      assert.equal(row.known[duration], "not-reported");
      assert.deepEqual(missingOf(row, [duration]), []);
      assert.equal(
        (await f.port.papers(f.dataset, new Map([[A, [PDF]]])))[0].state,
        "doubtful",
      );
      const before = await logText(f.env);
      assert.deepEqual(
        await f.port.submit(
          input(f.dataset, {
            run: "retry negative answer",
            additions: [{ result: object, values: { [duration]: absent } }],
          }),
          now,
        ),
        alreadyThere,
      );
      assert.equal(await logText(f.env), before);
    });
});
