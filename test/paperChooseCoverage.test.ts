import { assert } from "chai";
import { pathOf } from "./paperC1LiveFixtures";
import {
  chooseFixtures,
  closeMenu,
  command,
  entry,
  menu,
} from "./paperChooseFixture";
import { logText, num, point, savePoint } from "./paperDataFixtures";
import { openView, until } from "./paperViewFixture";

const fx = chooseFixtures();

describe("C2 field coverage from saved results", function () {
  this.timeout(20_000);

  before(fx.before);

  afterEach(fx.afterEach);

  after(fx.after);

  it("shows one paper to fill and one already covered in Choose and Allowed", async function () {
    const partial = await fx.live.item(
      "journalArticle",
      "Coverage of two results",
    );
    const complete = await fx.live.item(
      "journalArticle",
      "Coverage of all results",
    );
    await fx.live.pdf(partial);
    await fx.live.pdf(complete);
    const A = pathOf(partial);
    const B = pathOf(complete);
    const f = await fx.setup();
    await f.store.setMembers(
      f.dataset,
      [A, B].map((of) => ({ of, body: { state: "in" } })),
    );
    const save = async (paper: string, name: string, duration?: string) => {
      const result = point("38", name, "output-power", null);
      if (duration)
        result.values["pulse-duration"] = {
          value: num(duration, "ns"),
          place: null,
        };
      await savePoint(f.store, result, paper);
    };
    await save(A, "Partial A", "8");
    await save(A, "Partial B");
    await save(B, "Complete A", "7");
    const initial = await f.current();
    assert.lengthOf(
      initial.rows.filter(({ row }) => row.paper === A),
      2,
    );
    const before = await logText(f.env);
    const coverage =
      /1\s+papers?.*(?:again|read).*1\s+(?:papers?\s+)?(?:have|already)|1\s*篇.*(?:重读|重新读取).*1\s*篇.*已/i;
    const { page, answer } = await f.choose();
    const field = /pulse duration|脉冲宽度|脉冲时长/i;
    const choices = await menu(page, "data");
    await command(entry(choices, field));
    await closeMenu(page, choices);
    await until(
      () => coverage.test(page.act("add").title),
      "Choose counts a missing field on either result",
    );
    assert.equal(
      await logText(f.env),
      before,
      "chooser's coverage estimate is read-only",
    );
    page.press(page.act("cancel"));
    assert.isNull(await answer);

    const main = await openView(f.desk, f.sources);
    main.press(main.act("allowed"));
    await until(
      () => main.all(".data-sheet [data-act=data]")[0],
      "Allowed data selector",
    );
    const allowed = await menu(main, "data");
    await command(entry(allowed, field));
    await closeMenu(main, allowed);
    await until(
      () => coverage.test(main.words()),
      "Allowed announces the same coverage",
    );
    assert.include((await f.current()).extract, "pulse-duration");
    assert.deepEqual(
      (await f.current()).rows.map(({ row }) => row.point),
      initial.rows.map(({ row }) => row.point),
      "choosing extraction does not change saved results",
    );
  });
});
