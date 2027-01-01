import { assert } from "chai";
import type { PaperStore } from "../src/modules/paperData/contract";
import {
  A,
  B,
  ACT_STEPS,
  DATASET,
  acts,
  logText,
  now,
  point,
  submission,
  submit,
  askFor,
  readingPoint,
  explicitMembers,
  requireProposal,
} from "./paperDataFixtures";
import {
  C,
  cleanupDesk,
  deskFixture,
  hidden,
  libraryPaper,
  power,
  runningStore,
} from "./paperDeskFixtures";
import { gate, within } from "./paperServiceFixtures";

describe("Paper desk: failed acts and real recovery", function () {
  this.timeout(60_000);

  afterEach(cleanupDesk);

  const actions = [
    "save",
    "manual",
    "check",
    "remove",
    "take",
    "dismiss",
    "settleConflict",
    "saveDataset",
    "add",
    "takeOutPaper",
    "takeOutPoint",
    "putBack",
    "submit",
  ] as const;

  for (const action of actions) {
    for (const step of ACT_STEPS) {
      it(
        action +
          " at " +
          step +
          " fails visibly, and reopens the actual files without repeating the act",
        async function () {
          const f = await deskFixture({
            conflict: action === "settleConflict",
          });
          const { store, desk, dataset } = f;
          if (action === "settleConflict")
            await askFor(store, dataset, [power, "absorbed-pump-power"]);
          const [first] = (await submit(store)).readings;
          // The conflict fixture has already removed a 38 mW output.
          const waitingPoint =
            action === "settleConflict"
              ? point("210", "Waiting", "absorbed-pump-power")
              : point("38");
          const [waiting] = (
            await submit(store, submission([waitingPoint], "waiting"))
          ).readings;
          if (action === "putBack") {
            await store.setMembers(dataset, [
              { of: first.object, body: { state: "out" } },
            ]);
          }

          // The save case has its own draft. Other acts must leave this unrelated manual draft alone.
          const draftTarget = {
            paper: action === "save" ? A : B,
            object: action === "save" ? first.object : null,
          };
          const draft = await f.openCard(draftTarget.object, draftTarget.paper);
          desk.typeName(draft, "Keep the draft");
          desk.type(f.currentCard(), hidden, { text: "Nd:YAG" });
          const card = ["check", "remove"].includes(action)
            ? await f.openCard(first.object)
            : f.currentCard();
          await f.settled();
          const seen = f.displayed();
          const look = seen.toLookAt.find(({ paper }) => paper === A)!;
          f.papers.set(C, libraryPaper("New paper"));
          const proposal =
            action === "add"
              ? requireProposal(await desk.propose(seen, { papers: [C] }))
              : null;
          const datasetBody = { ...DATASET, name: "New dataset" };
          const failedPoint = readingPoint(point("47"));

          const calls = {
            save: () => desk.save(card),
            manual: () => desk.save(card),
            check: () => desk.check(card),
            remove: () => desk.remove(card),
            take: () => desk.take(look, waiting.entry),
            dismiss: () => desk.dismiss([waiting.entry]),
            settleConflict: () =>
              desk.settleConflict(look, f.seededObject!, "removed"),
            saveDataset: () => desk.saveDataset(null, datasetBody),
            add: () => desk.add(proposal!),
            takeOutPaper: () => desk.takeOut(seen, A),
            takeOutPoint: () => desk.takeOut(seen, first.object),
            putBack: () => desk.putBack(seen, first.object),
            submit: () =>
              store
                .readings("Codex")
                .submit(
                  { ...submission([failedPoint], "failed client"), dataset },
                  now(),
                ),
          };
          const before = await acts(f.env);
          const beforeView = await store.paper(A);
          const beforeMembership = await store.membership(dataset);
          const beforeRows = (await store.rows(dataset)).rows;
          const visits: string[] = [];
          f.env.onStep = async (seen) => {
            visits.push(seen);
            if (seen === step)
              throw new DOMException(
                "private fixture path",
                "QuotaExceededError",
              );
          };
          const answer = await Promise.resolve()
            .then<unknown>(calls[action])
            .catch((error: unknown) => error);
          assert.equal(
            visits.filter((visit) => visit === step).length,
            1,
            "injection was reached",
          );
          if (action === "submit")
            assert.deepInclude(answer as object, { reason: "disk-full" });
          else
            assert.deepEqual(answer, { kind: "failed", reason: "disk-full" });
          await f.settled();
          assert.equal(store.failed(), "disk-full");
          assert.deepInclude(desk.shown().part, {
            state: "running",
            failed: "disk-full",
          });
          assert.deepEqual(
            desk.shown().open?.rows.map(({ row }) => row),
            beforeRows,
          );
          assert.deepEqual(
            desk.shown().open?.papers.map(({ paper }) => paper),
            beforeMembership.papers.map(({ paper }) => paper),
          );
          assert.notInclude(
            JSON.stringify(desk.shown()),
            "private fixture path",
          );
          assert.deepEqual(await desk.saveDataset(null, datasetBody), {
            kind: "not-now",
          });

          delete f.env.onStep;
          await desk.reopen();
          await f.settled();
          const recovered = runningStore(f.part);
          assert.notStrictEqual(recovered, store);
          assert.isNull(recovered.failed());
          assert.deepInclude(desk.shown().part, {
            state: "running",
            failed: null,
          });
          const retain = desk
            .shown()
            .drafts.find(
              ({ paper, object }) =>
                paper === draftTarget.paper && object === draftTarget.object,
            );
          assert.equal(retain?.name, "Keep the draft");
          const written = await acts(f.env);
          assert.deepEqual(written.slice(0, before.length), before);
          const persisted = step !== "before-log";
          assert.lengthOf(written, before.length + Number(persisted));
          const membership = await recovered.membership(dataset);
          const paper = await recovered.paper(A);
          if (!persisted) {
            assert.deepEqual(paper, { ...beforeView, state: paper.state });
            assert.deepEqual(membership, {
              ...beforeMembership,
              state: membership.state,
            });
          } else {
            const entries = written.at(-1)!.entries;
            for (const entry of entries)
              assert.deepEqual<unknown>(
                (await recovered.history(entry.object)).find(
                  (item) => "id" in item && item.id === entry.id,
                ),
                entry,
              );
            const row = paper.rows.find(
              ({ object }) => object === first.object,
            );
            const members = recovered.readings("Claude").members(dataset);
            switch (action) {
              case "save":
                assert.deepInclude(row?.point, { name: "Keep the draft" });
                assert.deepEqual(row?.point.values[hidden].value, {
                  kind: "text",
                  text: "Nd:YAG",
                });
                break;
              case "manual":
                assert.deepInclude((await recovered.paper(B)).rows[0]?.point, {
                  name: "Keep the draft",
                });
                break;
              case "check":
                assert.deepInclude(row, {
                  state: "checked",
                  point: beforeView.rows[0].point,
                });
                break;
              case "remove":
                assert.isUndefined(row);
                break;
              case "take":
                assert.deepInclude(
                  paper.rows.find(({ object }) => object === waiting.object),
                  { point: readingPoint(waitingPoint), state: "not-checked" },
                );
                break;
              case "dismiss":
                assert.notInclude(
                  paper.waiting.map(({ entry }) => entry),
                  waiting.entry,
                );
                break;
              case "settleConflict":
                assert.isEmpty(paper.conflicts);
                assert.isEmpty(paper.rows);
                break;
              case "saveDataset":
                assert.deepInclude((await recovered.datasets()).at(-1), {
                  body: datasetBody,
                });
                break;
              case "add":
                assert.deepInclude(explicitMembers(members), {
                  paper: C,
                  always: false,
                });
                assert.deepEqual(members, membership.papers);
                break;
              case "takeOutPaper":
                assert.deepEqual(membership.out.papers, [A]);
                assert.notInclude(
                  members.map(({ paper }) => paper),
                  A,
                );
                break;
              case "takeOutPoint":
                assert.deepEqual(membership.out.points, [row]);
                break;
              case "putBack":
                assert.isEmpty(membership.out.points);
                assert.deepInclude((await recovered.rows(dataset)).rows, row);
                break;
              case "submit":
                assert.deepInclude(
                  paper.waiting.map(({ body }) => body.point),
                  failedPoint,
                );
            }
          }
          if (action === "save" || action === "manual") {
            const renewed = await f.openCard(
              draftTarget.object,
              draftTarget.paper,
            );
            assert.equal(renewed.typedName, "Keep the draft");
            const value = renewed.fields.find(({ field }) => field === hidden);
            assert.deepInclude(value?.draft, { text: "Nd:YAG" });
            if (action === "save" && persisted)
              assert.deepEqual(value?.value, { kind: "text", text: "Nd:YAG" });
          }
          assert.lengthOf(await acts(f.env), written.length);
        },
      );
    }
  }

  it("keeps failure distinct from malformed draft and store input refusal", async function () {
    const f = await deskFixture();
    const [reading] = (await submit(f.store)).readings;
    f.desk.type(await f.openCard(reading.object), power, { text: "1,064 mW" });
    f.desk.type(f.currentCard(), hidden, { text: "valid too" });
    const before = await logText(f.env);
    assert.deepEqual(await f.desk.save(f.currentCard()), { kind: "not-ready" });
    f.desk.type(f.currentCard(), power, { text: "103 mW" });
    f.desk.typeName(f.currentCard(), "x".repeat(81));
    assert.deepEqual(await f.desk.save(f.currentCard()), { kind: "refused" });
    assert.isNull(f.store.failed());
    assert.equal(await logText(f.env), before);
    assert.deepInclude(f.desk.shown().part, { state: "running", failed: null });
  });

  for (const switchOff of [false, true]) {
    it(
      "reopen waits for the act, coalesces presses and " +
        (switchOff ? "honours off" : "shows recovery before another act"),
      async function () {
        const f = await deskFixture();
        const [first] = (await submit(f.store)).readings;
        const card = await f.openCard(first.object);
        const writing = gate();
        const repairing = gate();
        // Leave a durable log line ahead of SQLite so reopening has a real repair boundary.
        f.env.onStep = async (step) => {
          if (step === "after-log") {
            await writing.hold();
            throw new DOMException("quota", "QuotaExceededError");
          }
          if (step === "before-repair") await repairing.hold();
        };
        const saving = f.desk.check(card);
        let firstOpen: Promise<void> | undefined;
        let secondOpen: Promise<void> | undefined;
        let turningOff: Promise<void> | undefined;
        let old: PaperStore | undefined;
        try {
          await writing.entered();
          old = runningStore(f.part);
          firstOpen = f.desk.reopen();
          secondOpen = f.desk.reopen();
          assert.deepEqual(
            await within(f.desk.check(card), "press during reopen"),
            { kind: "not-now" },
          );
          writing.release();
          await repairing.entered();
          assert.deepEqual(await saving, {
            kind: "failed",
            reason: "disk-full",
          });
          if (switchOff) {
            f.settings.enabled = false;
            turningOff = f.part.apply();
            await within(turningOff, "switch off during repair");
          }
        } finally {
          writing.release();
          repairing.release();
          await Promise.allSettled([saving, firstOpen, secondOpen, turningOff]);
          delete f.env.onStep;
        }
        await firstOpen;
        await secondOpen;
        await f.settled();
        if (switchOff) assert.deepEqual(f.desk.shown().part, { state: "off" });
        else {
          assert.notStrictEqual(runningStore(f.part), old);
          assert.equal(
            (await runningStore(f.part).paper(A)).rows[0].state,
            "checked",
          );
          assert.equal(f.displayed().rows[0].row.state, "checked");
        }
      },
    );
  }
});
