import { assert } from "chai";
import {
  A,
  B,
  DATASET,
  logText,
  point,
  savePoint,
  submission,
  submit,
  requireProposal,
} from "./paperDataFixtures";
import {
  C,
  cleanupDesk,
  deskFixture,
  hidden,
  libraryPaper,
  runningStore,
} from "./paperDeskFixtures";
import { gate } from "./paperServiceFixtures";

describe("Paper desk: admission during opening and write failure", function () {
  this.timeout(60_000);

  afterEach(cleanupDesk);

  for (const opening of ["first opening", "reopen"] as const) {
    it(
      "refuses all ten presses from a watcher before showing the store on " +
        opening,
      async function () {
        const f = await deskFixture({ conflict: true });
        const visible = await submit(
          f.store,
          submission(
            [
              point("102", "Check me"),
              point("38", "Remove me"),
              point("47", "Put me back"),
            ],
            "Visible points",
            B,
          ),
        );
        assert.isFalse(visible.waits);
        const [check, remove, excluded] = visible.readings;
        const waiting = await submit(
          f.store,
          submission([point("42"), point("43")], "Waiting points", B),
        );
        assert.isTrue(waiting.waits);
        const [take, dismiss] = waiting.readings;
        await f.store.setMembers(f.dataset, [
          { of: excluded.object, body: { state: "out" } },
        ]);
        const manual = await savePoint(f.store, undefined, B);
        const draftRow = manual.rows.find(
          ({ point }) => point.name === "By hand",
        )!;
        const checkCard = await f.openCard(check.object, B);
        const removeCard = await f.openCard(remove.object, B);
        f.desk.type(await f.openCard(draftRow.object, B), hidden, {
          text: "Pending draft",
        });
        const card = f.currentCard();
        const dataset = f.displayed();
        const conflict = dataset.toLookAt.find(({ paper }) => paper === A)!;
        const waitingPaper = dataset.toLookAt.find(({ paper }) => paper === B)!;
        assert.include(
          waitingPaper.waiting.map(({ entry }) => entry),
          take.entry,
        );
        assert.include(
          waitingPaper.waiting.map(({ entry }) => entry),
          dismiss.entry,
        );
        assert.include(
          dataset.out.points.map(({ object }) => object),
          excluded.object,
        );
        const [shownConflict] = conflict.conflicts;
        const [chosen] = shownConflict.results;
        f.papers.set(C, libraryPaper("Proposed paper"));
        const proposal = requireProposal(
          await f.desk.propose(dataset, { papers: [C] }),
        );
        const marker = "Dataset available after opening";
        if (opening === "reopen") {
          f.env.onStep = async (step) => {
            if (step === "after-log")
              throw new DOMException("Fixture quota", "QuotaExceededError");
          };
          try {
            assert.deepEqual(
              await f.desk.saveDataset(null, { ...DATASET, name: marker }),
              { kind: "failed", reason: "disk-full" },
            );
            await f.settled();
          } finally {
            delete f.env.onStep;
          }
        } else {
          await f.store.saveDataset(null, { ...DATASET, name: marker });
          f.settings.enabled = false;
          await f.part.apply();
          await f.settled();
        }

        // Use genuine inputs drawn from the same files before this opening.
        const desk = opening === "reopen" ? f.desk : f.newDesk();
        if (opening === "first opening") desk.openDataset(f.dataset);
        const frozen = await logText(f.env);
        const actions = {
          save: () => desk.save(card),
          check: () => desk.check(checkCard),
          remove: () => desk.remove(removeCard),
          take: () => desk.take(waitingPaper, take.entry),
          dismiss: () => desk.dismiss([dismiss.entry]),
          settleConflict: () =>
            desk.settleConflict(conflict, shownConflict.object, chosen.entry),
          saveDataset: () =>
            desk.saveDataset(null, { ...DATASET, name: "Too early" }),
          takeOut: () => desk.takeOut(dataset, A),
          putBack: () => desk.putBack(dataset, excluded.object),
          add: () => desk.add(proposal),
        };
        let tried = false;
        let presses: Promise<{ action: string; answer: unknown }[]> | undefined;
        const pressBeforeDisplay = () => {
          const part = f.part.state();
          if (tried || part.state !== "running" || part.store === f.store)
            return;
          if (desk.shown().datasets.some(({ body }) => body.name === marker))
            return;
          tried = true;
          presses = Promise.all(
            Object.entries(actions).map(async ([action, press]) => ({
              action,
              answer: await press().catch((error: unknown) => error),
            })),
          );
        };
        const unwatchDesk = desk.watch(pressBeforeDisplay);
        // Observe the same opening even if the desk suppresses notices until it has read it.
        const unwatchPart = f.part.watch(pressBeforeDisplay);
        try {
          if (opening === "reopen") await desk.reopen();
          else {
            f.settings.enabled = true;
            await f.part.apply();
          }
          await desk.settled();
          assert.isDefined(
            presses,
            "a watcher tried the presses before the new state was visible",
          );
          assert.deepEqual(
            await presses,
            Object.keys(actions).map((action) => ({
              action,
              answer: { kind: "not-now" },
            })),
          );
          assert.equal(await logText(f.env), frozen);
          assert.isTrue(
            desk.shown().datasets.some(({ body }) => body.name === marker),
          );
          const store = runningStore(f.part);
          assert.notStrictEqual(store, f.store);
          assert.deepEqual(
            (await store.membership(f.dataset)).papers.map(
              ({ paper }) => paper,
            ),
            [A, B],
          );
          assert.notProperty(
            (await store.paper(B)).rows.find(
              ({ object }) => object === draftRow.object,
            )!.point.values,
            hidden,
          );
        } finally {
          unwatchDesk();
          unwatchPart();
          await presses;
        }
      },
    );
  }

  it("reports not-now for a press queued behind the write that failed", async function () {
    const f = await deskFixture();
    const before = await logText(f.env);
    const pause = gate();
    let attempts = 0;
    f.env.onStep = async (step) => {
      if (step !== "before-log") return;
      attempts++;
      await pause.hold();
      throw new DOMException("Fixture quota", "QuotaExceededError");
    };
    const first = f.desk.saveDataset(null, { ...DATASET, name: "First press" });
    let second: typeof first | undefined;
    try {
      await pause.entered();
      second = f.desk.saveDataset(null, { ...DATASET, name: "Second press" });
    } finally {
      pause.release();
      await Promise.allSettled([first, second]);
      delete f.env.onStep;
    }
    assert.deepEqual(await first, { kind: "failed", reason: "disk-full" });
    assert.equal(attempts, 1);
    assert.equal(await logText(f.env), before);
    assert.deepEqual(await second, { kind: "not-now" });
  });
});
