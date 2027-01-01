import { assert } from "chai";
import type { PaperStore } from "../src/modules/paperData/contract";
import {
  A,
  B,
  DATASET,
  SNAPSHOT,
  acts,
  logText,
  num,
  point,
  savePoint,
  submission,
  submit,
  askFor,
  readingPoint,
} from "./paperDataFixtures";
import {
  cleanupDesk,
  deskFixture,
  hidden,
  power,
  resultHistory,
} from "./paperDeskFixtures";
import { gate } from "./paperServiceFixtures";

type DeskFixture = Awaited<ReturnType<typeof deskFixture>>;

function lookAt(f: DeskFixture) {
  const paper = f.displayed().toLookAt.find((row) => row.paper === A);
  if (!paper) throw new Error("Expected paper A under To look at");
  return paper;
}

async function userChange(
  store: PaperStore,
  object: string,
  change: "correction" | "check" | "removal",
) {
  const { state } = await store.paper(A);
  const seen = { paper: A, state, object };
  const answer =
    change === "check"
      ? await store.check(seen)
      : await store.saveResult({
          ...seen,
          snapshot: SNAPSHOT,
          point:
            change === "removal"
              ? "removed"
              : point("77", "Another result", power, null),
        });
  assert.equal(answer.kind, "saved");
}

describe("Paper desk: acts use the drawn state", function () {
  this.timeout(60_000);

  afterEach(cleanupDesk);

  for (const act of [
    "save",
    "manual",
    "check",
    "remove",
    "take",
    "settleConflict",
  ] as const) {
    for (const change of [
      "reading",
      "correction",
      "check",
      "removal",
      "dismissal",
    ] as const) {
      it(
        act + " detects an intervening " + change + " of the same paper",
        async function () {
          const f = await deskFixture({ conflict: act === "settleConflict" });
          const { store, desk } = f;
          if (act === "settleConflict")
            await askFor(store, f.dataset, [power, "absorbed-pump-power"]);
          // The conflict fixture has already removed a 38 mW output.
          const otherPoint =
            act === "settleConflict"
              ? point("210", "Other", "absorbed-pump-power")
              : point("38", "Other");
          const initial = await submit(
            store,
            submission([point(), otherPoint]),
          );
          const [target, other] = initial.readings;
          if (initial.waits) {
            const view = await store.paper(A);
            const answer = await store.saveResult({
              paper: A,
              state: view.state,
              snapshot: SNAPSHOT,
              object: other.object,
              point: view.waiting.find(({ entry }) => entry === other.entry)!
                .body.point!,
            });
            assert.equal(answer.kind, "saved");
          }
          const waiting = (
            await submit(store, submission([point("45")], "take"))
          ).readings[0];
          const dismissible = (
            await submit(store, submission([point("46")], "dismiss"))
          ).readings[0];
          const targetCard = await f.openCard(
            act === "save" || act === "check" || act === "remove"
              ? target.object
              : null,
          );
          if (act === "check" || act === "remove") await f.openCard(null);
          if (act === "manual") desk.typeName(f.currentCard(), "New point");
          desk.type(f.currentCard(), hidden, { text: "Nd:YAG" });
          const drawn =
            act === "save" || act === "manual" ? f.currentCard() : targetCard;
          const entry = lookAt(f);
          const chosen = entry.conflicts[0]?.results[0];
          const press = (card = drawn, seen = entry) =>
            act === "take"
              ? desk.take(seen, waiting.entry)
              : act === "settleConflict"
                ? desk.settleConflict(seen, chosen.object, chosen.entry)
                : act === "manual"
                  ? desk.save(card)
                  : desk[act](card);

          if (change === "reading")
            await submit(store, submission([point("47")], "intervening"));
          else if (change === "dismissal")
            await store.dismiss([dismissible.entry]);
          else await userChange(store, other.object, change);
          await f.settled();
          const frozen = await logText(f.env);
          assert.deepEqual(await press(), { kind: "changed" });
          await f.settled();
          assert.equal(
            await logText(f.env),
            frozen,
            "no silent retry or extra act",
          );
          assert.deepInclude(
            f.currentCard().fields.find(({ field }) => field === hidden)?.draft,
            { kind: "text", text: "Nd:YAG" },
          );

          if (act === "check" || act === "remove") {
            // The manual draft must survive a late answer to an act on a different card.
            assert.isNull(f.currentCard().object);
            await f.openCard(target.object);
          }
          const renewed = f.currentCard();
          if (act === "save" || act === "manual") {
            assert.equal(renewed.state, (await store.paper(A)).state);
            assert.isFalse(renewed.stale);
          }
          const freshEntry =
            act === "take" || act === "settleConflict" ? lookAt(f) : entry;
          const before = (await acts(f.env)).length;
          assert.deepEqual(await press(renewed, freshEntry), { kind: "saved" });
          const after = await acts(f.env);
          assert.lengthOf(after, before + 1);
          const object =
            act === "take"
              ? waiting.object
              : act === "settleConflict"
                ? chosen.object
                : act === "manual"
                  ? after.at(-1)!.entries[0].object
                  : target.object;
          const last = (await resultHistory(store, object)).at(-1)!;
          assert.equal(last.id, after.at(-1)!.entries[0].id);
          const rows = (await store.paper(A)).rows;
          const row = rows.find((item) => item.object === object);
          if (act === "remove") {
            assert.isUndefined(row);
            assert.propertyVal(last.body, "removed", true);
          } else {
            const original = readingPoint(point());
            const expected =
              act === "take"
                ? freshEntry.waiting.find(
                    ({ entry }) => entry === waiting.entry,
                  )!.body.point
                : act === "settleConflict"
                  ? chosen.point
                  : act === "manual"
                    ? {
                        name: "New point",
                        why: "other",
                        values: {
                          [hidden]: {
                            value: { kind: "text", text: "Nd:YAG" },
                            place: null,
                          },
                        },
                      }
                    : {
                        ...original,
                        values:
                          act === "save"
                            ? {
                                ...original.values,
                                [hidden]: {
                                  ...original.values[hidden],
                                  value: { kind: "text", text: "Nd:YAG" },
                                  placeOfEarlier: true,
                                },
                              }
                            : original.values,
                      };
            assert.deepEqual(row?.point, expected);
            assert.deepEqual(last.body.point, expected);
            if (act === "check" || act === "manual")
              assert.equal(row?.state, "checked");
            if (act === "take") assert.notEqual(row?.state, "checked");
          }
        },
      );
    }
  }

  it("requires a second check when a hidden field of the drawn row changes", async function () {
    const f = await deskFixture();
    const first = readingPoint(point());
    first.values[hidden] = {
      value: { kind: "text", text: "Nd:YAG" },
      place: first.values[power].place,
    };
    const [reading] = (await submit(f.store, submission([first]))).readings;
    const drawn = await f.openCard(reading.object);
    const changed = structuredClone(first);
    changed.values[hidden].value = { kind: "text", text: "Yb:YAG" };
    assert.equal(
      (
        await f.store.saveResult({
          paper: A,
          state: drawn.state,
          snapshot: SNAPSHOT,
          object: reading.object,
          point: changed,
        })
      ).kind,
      "saved",
    );
    await f.settled();
    assert.deepInclude(
      f.currentCard().fields.find(({ field }) => field === hidden),
      first.values[hidden],
    );
    const before = await resultHistory(f.store, reading.object);
    assert.deepEqual(await f.desk.check(drawn), { kind: "changed" });
    assert.deepEqual(await resultHistory(f.store, reading.object), before);
    const renewed = f.currentCard();
    assert.deepInclude(
      renewed.fields.find(({ field }) => field === hidden),
      changed.values[hidden],
    );
    assert.equal(renewed.rowState, "not-checked");
    assert.deepEqual(await f.desk.check(renewed), { kind: "saved" });
    const last = (await resultHistory(f.store, reading.object)).at(-1)!;
    assert.deepInclude(last.body, {
      point: {
        ...changed,
        values: {
          ...changed.values,
          [hidden]: { ...changed.values[hidden], placeOfEarlier: true },
        },
      },
      checked: true,
    });
  });

  it("saves exactly the drawn revision while a later reading and later typing leave it stale", async function () {
    const f = await deskFixture();
    const initial = readingPoint(point());
    initial.values[hidden] = {
      value: { kind: "text", text: "Yb:YAG" },
      place: initial.values[power].place,
    };
    const { object } = (await submit(f.store, submission([initial])))
      .readings[0];
    const card = await f.openCard(object);
    assert.deepInclude(
      card.fields.find(({ field }) => field === hidden),
      initial.values[hidden],
    );
    f.desk.type(card, power, { text: "121 mW" });
    const drawn = f.currentCard();
    const pause = gate();
    f.env.onStep = async (step) => {
      if (step === "before-log") await pause.hold();
    };
    const saving = f.desk.save(drawn);
    let later: Promise<unknown> | undefined;
    try {
      await pause.entered();
      f.desk.type(drawn, power, { text: "122 mW" });
      later = submit(f.store, submission([point("49")], "later"));
      pause.release();
      assert.deepEqual(await saving, { kind: "saved" });
      await later;
    } finally {
      pause.release();
      await Promise.allSettled([saving, later]);
      delete f.env.onStep;
    }
    await f.settled();
    const last = (await resultHistory(f.store, object)).at(-1)!;
    assert.deepEqual(last.body.point.values, {
      ...initial.values,
      [power]: {
        value: num("121", "mW"),
        place: initial.values[power].place,
        placeOfEarlier: true,
      },
      [hidden]: initial.values[hidden],
    });
    assert.isTrue(f.currentCard().stale);
    assert.deepInclude(
      f.currentCard().fields.find(({ field }) => field === power)?.draft,
      { text: "122 mW" },
    );
  });

  it("a save that ends in another dataset leaves the other card and its draft alone", async function () {
    const f = await deskFixture();
    const second = await f.store.saveDataset(null, {
      ...DATASET,
      name: "Second",
    });
    const [row] = (await savePoint(f.store)).rows;
    f.desk.typeName(await f.openCard(null, B), "second draft");
    f.desk.type(await f.openCard(row.object), hidden, { text: "first draft" });
    const pause = gate();
    f.env.onStep = async (step) => {
      if (step === "before-log") await pause.hold();
    };
    const saving = f.desk.save(f.currentCard());
    try {
      await pause.entered();
      f.desk.openDataset(second);
      f.desk.openCard({ paper: B, object: null });
    } finally {
      pause.release();
      await Promise.allSettled([saving]);
      delete f.env.onStep;
    }
    assert.deepEqual(await saving, { kind: "saved" });
    await f.settled();
    assert.equal(f.displayed().object, second);
    assert.deepInclude(f.currentCard(), {
      paper: B,
      typedName: "second draft",
      draft: true,
    });
    assert.deepEqual(
      (await resultHistory(f.store, row.object)).at(-1)!.body.point.values[
        hidden
      ].value,
      { kind: "text", text: "first draft" },
    );
  });

  for (const scope of ["one", "run"] as const) {
    it(
      "dismisses exactly the drawn readings of " +
        scope +
        " and preserves a user's result and draft",
      async function () {
        const f = await deskFixture();
        const first = (
          await submit(
            f.store,
            submission([point(), point("38", "Other")], "shared"),
          )
        ).readings;
        const waiting = (
          await submit(f.store, submission([point("43")], "shared"))
        ).readings[0];
        await userChange(f.store, first[0].object, "check");
        f.desk.type(await f.openCard(first[0].object), hidden, {
          text: "keep me",
        });
        const drawn =
          scope === "one"
            ? [waiting.entry]
            : f.displayed().runs.find(({ run }) => run === "shared")!.readings;
        assert.sameMembers(
          drawn,
          scope === "one" ? [waiting.entry] : [first[1].entry, waiting.entry],
        );
        const late = (
          await submit(f.store, submission([point("48")], "shared"))
        ).readings[0];
        const before = (await acts(f.env)).length;
        assert.deepEqual(await f.desk.dismiss(drawn), { kind: "saved" });
        const view = await f.store.paper(A);
        assert.deepEqual(
          view.waiting.map(({ entry }) => entry),
          [late.entry],
        );
        assert.deepEqual(
          view.rows.map(({ object }) => object),
          scope === "one"
            ? [first[0].object, first[1].object]
            : [first[0].object],
        );
        const written = await acts(f.env);
        assert.lengthOf(written, before + 1);
        for (const entry of written.at(-1)!.entries)
          assert.isNotEmpty(await f.store.history(entry.object));
        assert.lengthOf(await resultHistory(f.store, first[0].object), 1);
        await f.settled();
        assert.deepInclude(
          f.currentCard().fields.find(({ field }) => field === hidden)?.draft,
          { text: "keep me" },
        );
      },
    );
  }
});
