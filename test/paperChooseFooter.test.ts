import { assert } from "chai";
import { DEFAULT_RULE } from "../src/modules/paperData/contract";
import {
  current,
  duration,
  energy,
  held,
  input,
  laser,
  taken,
} from "./paperC1Fixtures";
import { A, DATASET, num, savePoint } from "./paperDataFixtures";
import { deskFixture, power } from "./paperDeskFixtures";
import {
  byHand,
  cleanupViews,
  endWindow,
  openView,
  staged,
  startWindow,
  until,
} from "./paperViewFixture";

describe("C2 results and footer in the Data view", function () {
  this.timeout(25_000);

  before(startWindow);

  afterEach(cleanupViews);

  after(endWindow);

  it("names a checked result's two new values in both table and card", async function () {
    const f = await deskFixture();
    const manual = laser();
    for (const value of Object.values(manual.values)) value.place = null;
    const {
      rows: [initial],
    } = await savePoint(f.store, manual);
    taken(
      await f.store
        .readings("Claude")
        .submit(input(f.dataset, { run: "PDF inventory" }), current()),
    );
    await f.store.saveDataset(f.dataset, {
      ...DATASET,
      reads: DEFAULT_RULE,
      fields: [power, duration, energy],
      extract: [duration, energy],
    });
    taken(
      await f.store.readings("Claude").submit(
        input(f.dataset, {
          run: "two fields",
          additions: [
            {
              result: initial.object,
              values: {
                [duration]: held("8", "ns"),
                [energy]: held("7", "nJ"),
              },
            },
          ],
        }),
        current(),
      ),
    );
    const page = await openView(f.desk);
    const phrase = /checked[,，].*2 new values|已检查.*2.*新|已核对.*2.*新/i;
    assert.match(
      page.told(page.row(initial.object)),
      phrase,
      "table label not built",
    );
    await page.openCard(initial.object);
    assert.match(page.told(page.card!), phrase);
    assert.equal(page.stateOf(page.field(power)), "checked");
    assert.equal(page.stateOf(page.field(duration)), "not-checked");
    assert.equal(page.stateOf(page.field(energy)), "not-checked");
  });

  it("keeps the table and chart fixed through a footer notice and scrolls the last row free", async function () {
    const f = await deskFixture();
    for (let n = 0; n < 28; n++)
      await byHand(
        f.store,
        `Footer point ${n}`,
        { [power]: num(String(n + 1), "mW") },
        A,
      );
    const stage = staged(f.desk);
    const page = await openView(stage.desk);
    page.win.resizeTo(900, 640);
    await until(() => page.win.innerWidth < 950, "workable narrow window");
    const footer = () => page.one(".data-footer");
    const rect = (element: Pick<Element, "getBoundingClientRect">) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y, width, height];
    };
    const notice = async (on: boolean) => {
      stage.show((view) => ({
        ...view,
        part:
          view.part.state !== "running"
            ? view.part
            : {
                ...view.part,
                notices: {
                  ...view.part.notices,
                  lastAct: on ? "may-be-lost" : "whole",
                  databaseSetAside: on
                    ? "papers with a long name set aside after recovery.sqlite"
                    : null,
                },
              },
      }));
      await page.drawn();
    };

    const heights = footer().getBoundingClientRect().height;
    const viewport = () => page.scrollerOf(page.rows[0]);
    const initial = rect(viewport());
    await notice(true);
    assert.isAbove(
      footer().getBoundingClientRect().height,
      heights + 8,
      "the notice takes another line",
    );
    assert.deepEqual(
      rect(viewport()),
      initial,
      "footer overlay not built for the table",
    );
    assert.isBelow(
      footer().getBoundingClientRect().top,
      viewport().getBoundingClientRect().bottom,
    );
    viewport().scrollTop = viewport().scrollHeight;
    await page.frames();
    assert.isAtMost(
      page.rows.at(-1)!.getBoundingClientRect().bottom,
      footer().getBoundingClientRect().top + 1,
      "the last row scrolls entirely above the footer",
    );
    await notice(false);
    assert.deepEqual(rect(viewport()), initial);

    await page.toChart();
    assert.exists(page.figure);
    const chart = rect(page.chart);
    const drawing = rect(page.figure!);
    await notice(true);
    assert.deepEqual(
      rect(page.chart),
      chart,
      "footer overlay not built for the chart",
    );
    assert.deepEqual(rect(page.figure!), drawing);
    await notice(false);
    assert.deepEqual(rect(page.chart), chart);
  });
});
