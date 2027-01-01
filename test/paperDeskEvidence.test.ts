import { assert } from "chai";
import type {
  Doubt,
  DoubtReason,
  OperatingPoint,
} from "../src/modules/paperData/contract";
import {
  A,
  B,
  PDF,
  SNAPSHOT,
  logText,
  now,
  num,
  point,
  submission,
  submit,
  askFor,
  readingPoint,
} from "./paperDataFixtures";
import {
  cleanupDesk,
  deskFixture,
  power,
  hidden,
  resultHistory,
  sourcePlace,
} from "./paperDeskFixtures";

const pump = "absorbed-pump-power";
const contradiction = point("300");
contradiction.values[pump] = { value: num("210", "mW"), place: sourcePlace };
const cases: {
  reason: Exclude<DoubtReason, "unread-pages">;
  point: OperatingPoint;
  blank?: true;
}[] = [
  { reason: "not-on-page", point: point("333") },
  { reason: "other-quantity", point: point("210") },
  {
    reason: "from-figure",
    point: point("102", "Figure", power, {
      ...sourcePlace,
      source: "figure",
    }),
  },
  { reason: "page-without-text", point: point(), blank: true },
  {
    reason: "outside-limits",
    point: {
      ...point(),
      values: { wavelength: { value: num("99", "nm"), place: sourcePlace } },
    },
  },
  { reason: "contradiction", point: contradiction },
];

describe("Paper desk: values, doubt, provenance and conflicts", function () {
  this.timeout(60_000);

  afterEach(cleanupDesk);

  for (const { reason, point: draft, blank } of cases) {
    it(
      "shows " + reason + " on the row, whole card and To look at",
      async function () {
        const f = await deskFixture();
        await askFor(f.store, f.dataset, Object.keys(draft.values));
        // Synthetic dependency blocks isolate projection; recorded PDF parsing is tested by package 1.
        const pages = now();
        if (blank) pages.pages[0].pages[0]!.blocks = [];
        const [reading] = (await submit(f.store, submission([draft]), pages))
          .readings;
        const [row] = (await f.store.paper(A)).rows;
        assert.equal(row.state, "doubtful");
        assert.include(
          row.doubts.map(({ reason }) => reason),
          reason,
        );
        const card = await f.openCard(reading.object);
        assert.equal(card.rowState, "doubtful");
        assert.deepEqual(f.displayed().rows[0].row, row);
        assert.deepEqual(f.displayed().toLookAt[0].doubtful, [row]);
        for (const [field, held] of Object.entries(draft.values)) {
          const shown = card.fields.find((value) => value.field === field);
          assert.deepInclude(shown, {
            ...held,
            doubts: row.doubts.filter((doubt) => doubt.field === field),
          });
        }
        assert.deepEqual(
          card.doubts,
          row.doubts.filter(({ field }) => field === null),
        );
      },
    );
  }

  it("shows to-read, a clear unchecked result, a checked result, and doubtful no laser result", async function () {
    const f = await deskFixture();
    assert.deepInclude(
      f.displayed().papers.find(({ paper }) => paper === A),
      { state: "to-read", toLookAt: false },
    );
    const [a] = (await submit(f.store)).readings;
    const card = await f.openCard(a.object);
    assert.equal(card.rowState, "not-checked");
    assert.isEmpty(f.displayed().toLookAt);
    assert.deepEqual(await f.desk.check(card), { kind: "saved" });
    const [b] = (
      await submit(f.store, submission([], "no laser", B), {
        ...now(),
        pages: [],
      })
    ).readings;
    await f.settled();
    const [checked] = (await f.store.paper(A)).rows;
    assert.equal(checked.state, "checked");
    assert.deepEqual(f.displayed().rows[0].row, checked);
    assert.equal((await f.openCard(a.object)).rowState, "checked");
    assert.deepInclude(
      f.displayed().papers.find(({ paper }) => paper === B),
      { state: "nothing", toLookAt: true },
    );
    const nothing = {
      entry: b.entry,
      doubts: [{ field: null, reason: "unread-pages" as const }],
    };
    assert.deepEqual((await f.store.paper(B)).nothing, nothing);
    assert.deepEqual(
      f.displayed().toLookAt.find(({ paper }) => paper === B)?.nothing,
      nothing,
    );
    assert.deepEqual(await f.desk.dismiss([b.entry]), { kind: "saved" });
    await f.settled();
    assert.isNull((await f.store.paper(B)).nothing);
    assert.deepInclude(
      f.displayed().papers.find(({ paper }) => paper === B),
      { state: "none-left", toLookAt: false },
    );
  });

  for (const dismissed of [false, true]) {
    it(
      "uses the selected source even for equal values and places" +
        (dismissed ? ", until it is dismissed" : ""),
      async function () {
        const f = await deskFixture();
        const [first] = (await submit(f.store)).readings;
        assert.deepEqual(await f.desk.check(await f.openCard(first.object)), {
          kind: "saved",
        });
        const changedText = now();
        changedText.pages[0].pages[0]!.blocks = [
          { type: "paragraph", text: "Nothing measured here" },
        ];
        const [waiting] = (
          await submit(
            f.store,
            submission([point()], "same value, different doubt"),
            changedText,
          )
        ).readings;
        const [other] = (
          await submit(f.store, submission([point("38")], "other source"))
        ).readings;
        const card = await f.openCard(first.object);
        const doubts: Doubt[] = [{ field: power, reason: "not-on-page" }];
        const beforeDraft = await logText(f.env);
        const checked = f.displayed().rows[0];
        assert.isTrue(f.desk.takeFields(card, waiting.entry, [power]));
        const shown = f.currentCard();
        assert.equal(shown.uses, waiting.entry);
        assert.deepEqual(
          shown.fields.find(({ field }) => field === power)?.draft,
          {
            kind: "taken",
            held: point().values[power],
            doubts,
          },
        );
        assert.equal(await logText(f.env), beforeDraft);
        assert.deepEqual(f.displayed().rows[0], {
          row: checked.row,
          draft: true,
        });
        assert.equal(checked.row.state, "checked");
        assert.deepEqual(
          f.displayed().toLookAt[0].waiting.map(({ entry }) => entry),
          [waiting.entry, other.entry],
        );
        assert.isFalse(f.desk.takeFields(shown, other.entry, [power]));
        assert.deepEqual(f.currentCard(), shown);
        if (dismissed) {
          assert.deepEqual(await f.desk.dismiss([waiting.entry]), {
            kind: "saved",
          });
          await f.desk.renew(shown);
          await f.settled();
          const before = await logText(f.env);
          const renewal = f.currentCard();
          assert.equal(renewal.uses, waiting.entry);
          assert.deepEqual(
            renewal.fields.find(({ field }) => field === power)?.draft,
            {
              kind: "taken",
              held: point().values[power],
              doubts,
            },
          );
          assert.deepEqual(await f.desk.save(renewal), { kind: "not-ready" });
          assert.equal(await logText(f.env), before);
          assert.isTrue(f.desk.shown().drafts.length > 0);
          f.desk.type(f.currentCard(), power, null);
          assert.isTrue(
            f.desk.takeFields(f.currentCard(), other.entry, [power]),
          );
        } else {
          assert.deepEqual(await f.desk.save(shown), { kind: "saved" });
          await f.settled();
          const view = await f.store.paper(A);
          assert.deepInclude(view.rows[0], {
            state: "doubtful",
            doubts,
            point: readingPoint(point()),
          });
          assert.deepEqual(
            view.waiting.map(({ entry }) => entry),
            [other.entry],
          );
          assert.deepInclude(
            (await resultHistory(f.store, first.object)).at(-1)!.body,
            { checked: false, doubts },
          );
          const saved = await f.openCard(first.object);
          assert.deepEqual(f.displayed().rows[0], {
            row: view.rows[0],
            draft: false,
          });
          assert.equal(saved.rowState, "doubtful");
          assert.isNull(saved.uses);
          assert.deepInclude(
            saved.fields.find(({ field }) => field === power),
            {
              value: point().values[power].value,
              place: point().values[power].place,
              doubts,
              draft: null,
            },
          );
          assert.deepInclude(f.displayed().toLookAt[0], {
            doubtful: view.rows,
            waiting: view.waiting,
          });
        }
      },
    );
  }

  for (const settlement of [
    "same-draft",
    "later",
    "remove",
    "type-again",
    "new-value",
    "new-place",
  ] as const) {
    it(
      "keeps the earlier place and binds confirmation to what was shown: " +
        settlement,
      async function () {
        const f = await deskFixture();
        await askFor(f.store, f.dataset, [power, "wavelength"]);
        const initial = point();
        initial.values.wavelength = {
          value: num("99", "nm"),
          place: sourcePlace,
        };
        const [reading] = (await submit(f.store, submission([initial])))
          .readings;
        const otherDoubts = reading.doubts.filter(
          ({ field }) => field !== power,
        );
        assert.isNotEmpty(otherDoubts);
        f.desk.type(await f.openCard(reading.object), power, {
          text: "120 mW",
        });
        if (settlement === "same-draft")
          f.desk.settlePlace(f.currentCard(), power, "confirmed");
        assert.deepEqual(await f.desk.save(f.currentCard()), { kind: "saved" });
        let row = (await f.store.paper(A)).rows[0];
        assert.deepEqual(row.doubts, otherDoubts);
        assert.deepEqual(row.point.values[power], {
          value: num("120", "mW"),
          place: sourcePlace,
          ...(settlement === "same-draft" ? {} : { placeOfEarlier: true }),
        });
        const corrected = await f.openCard(reading.object);
        assert.deepEqual(f.displayed().rows[0], { row, draft: false });
        assert.deepEqual(f.displayed().toLookAt[0].doubtful, [row]);
        assert.equal(corrected.rowState, "doubtful");
        assert.deepInclude(
          corrected.fields.find(({ field }) => field === power),
          {
            value: num("120", "mW"),
            place: sourcePlace,
            placeOfEarlier: settlement !== "same-draft",
            doubts: [],
            draft: null,
          },
        );
        assert.deepInclude(
          corrected.fields.find(({ field }) => field === "wavelength"),
          {
            value: num("99", "nm"),
            place: sourcePlace,
            doubts: otherDoubts,
            draft: null,
          },
        );
        if (settlement === "same-draft") return;
        f.desk.settlePlace(
          corrected,
          power,
          settlement === "remove" ? "removed" : "confirmed",
        );
        if (settlement === "type-again") {
          f.desk.type(f.currentCard(), power, { text: "121 mW" });
          assert.isNull(
            f.currentCard().fields.find(({ field }) => field === power)!
              .settled,
          );
        }
        if (settlement === "new-value" || settlement === "new-place") {
          f.desk.type(f.currentCard(), hidden, { text: "keep draft" });
          const old = f.currentCard();
          const changed = structuredClone(row.point);
          const newer = changed.values[power];
          let uses: string | undefined;
          if (settlement === "new-value") newer.value = num("122", "mW");
          else {
            newer.place = { ...sourcePlace, part: "Panel B" };
            delete newer.placeOfEarlier;
            const reading = { ...changed, values: { [power]: newer } };
            uses = (await submit(f.store, submission([reading], "other place")))
              .readings[0].entry;
          }
          const saved = await f.store.saveResult({
            paper: A,
            object: row.object,
            state: (await f.store.paper(A)).state,
            snapshot: SNAPSHOT,
            point: changed,
            ...(uses ? { uses, taken: [power] } : {}),
          });
          assert.equal(saved.kind, "saved");
          const frozen = await logText(f.env);
          assert.deepEqual(await f.desk.save(old), { kind: "changed" });
          assert.equal(await logText(f.env), frozen);
          const renewed = f.currentCard();
          assert.isNull(
            renewed.fields.find(({ field }) => field === power)!.settled,
          );
          assert.deepInclude(
            renewed.fields.find(({ field }) => field === hidden)?.draft,
            { text: "keep draft" },
          );
          assert.deepEqual(await f.desk.save(renewed), { kind: "saved" });
          assert.deepEqual(
            (await f.store.paper(A)).rows[0].point.values[power],
            newer,
          );
          return;
        }
        assert.deepEqual(await f.desk.save(f.currentCard()), { kind: "saved" });
        row = (await f.store.paper(A)).rows[0];
        assert.deepEqual(row.doubts, otherDoubts);
        assert.deepEqual(row.point.values[power], {
          value: num(settlement === "type-again" ? "121" : "120", "mW"),
          place: settlement === "remove" ? null : sourcePlace,
          ...(settlement === "type-again" ? { placeOfEarlier: true } : {}),
        });
        if (settlement === "type-again") {
          assert.deepEqual(await f.desk.check(await f.openCard(row.object)), {
            kind: "saved",
          });
          assert.isTrue(
            (await f.store.paper(A)).rows[0].point.values[power].placeOfEarlier,
          );
        }
      },
    );
  }

  it("confirms only the selected field's earlier place", async function () {
    const f = await deskFixture();
    const pump = "absorbed-pump-power";
    await askFor(f.store, f.dataset, [power, pump]);
    const pumpPlace = { ...sourcePlace, page: 1, label: "2" };
    const initial = point();
    initial.values[pump] = { value: num("210", "mW"), place: pumpPlace };
    const current = now();
    current.pages[0].pages.push({
      label: pumpPlace.label,
      blocks: [{ type: "paragraph", text: "Absorbed pump power: 210 mW." }],
    });
    current.pages[0].given.push(true);
    const [reading] = (await submit(f.store, submission([initial]), current))
      .readings;

    f.desk.type(await f.openCard(reading.object), power, { text: "120 mW" });
    f.desk.type(f.currentCard(), pump, { text: "220 mW" });
    assert.deepEqual(await f.desk.save(f.currentCard()), { kind: "saved" });
    const corrected = await f.openCard(reading.object);
    for (const id of [power, pump])
      assert.isTrue(
        corrected.fields.find(({ field }) => field === id)?.placeOfEarlier,
      );

    f.desk.settlePlace(corrected, power, "confirmed");
    assert.deepEqual(await f.desk.save(f.currentCard()), { kind: "saved" });
    const expected = {
      [power]: { value: num("120", "mW"), place: sourcePlace },
      [pump]: {
        value: num("220", "mW"),
        place: pumpPlace,
        placeOfEarlier: true,
      },
    } satisfies OperatingPoint["values"];
    const [saved] = (await f.store.paper(A)).rows;
    assert.deepEqual(saved.point.values, {
      ...readingPoint(initial).values,
      ...expected,
    });

    const redrawn = await f.openCard(reading.object);
    assert.deepInclude(
      redrawn.fields.find(({ field }) => field === power),
      {
        ...expected[power],
        placeOfEarlier: false,
      },
    );
    assert.deepInclude(
      redrawn.fields.find(({ field }) => field === pump),
      expected[pump],
    );
  });

  for (const change of [
    "same",
    "before",
    "after",
    "missing",
    "failed",
    "hang",
  ] as const) {
    it(
      "opens the displayed page with file identity checked " + change,
      async function () {
        const f = await deskFixture({ limit: 500 });
        const [reading] = (await submit(f.store)).readings;
        const shown = await f.openCard(reading.object);
        const place = shown.fields.find(({ field }) => field === power)!.place!;
        assert.isEmpty(f.opened);
        const replacement = "a".repeat(32);
        if (change === "before") f.hashes.set(PDF.key, replacement);
        if (change === "after") {
          const open = f.partsForDesk.openPdf;
          f.partsForDesk.openPdf = async (...args) => {
            await open(...args);
            f.hashes.set(PDF.key, replacement);
          };
        }
        if (change === "missing") f.hashes.delete(PDF.key);
        if (change === "failed")
          f.partsForDesk.text.md5 = async () => {
            throw new Error("private path");
          };
        if (change === "hang")
          f.partsForDesk.text.md5 = () => new Promise<never>(() => {});
        const before = await logText(f.env);
        assert.equal(
          await f.desk.openPlace(A, place),
          change === "same"
            ? "opened"
            : change === "before" || change === "after"
              ? "other-file"
              : change === "missing"
                ? "missing"
                : "unknown",
        );
        assert.deepEqual(
          f.opened,
          ["same", "before", "after"].includes(change)
            ? [
                {
                  paper: A,
                  key: PDF.key,
                  page: change === "before" ? null : place.page,
                },
              ]
            : [],
        );
        assert.equal(await logText(f.env), before);
      },
    );
  }

  for (const choice of ["result", "removed"] as const) {
    it(
      "settles both heads of a removal conflict as " + choice,
      async function () {
        const f = await deskFixture({ conflict: true });
        const row = f.displayed().toLookAt.find(({ paper }) => paper === A)!;
        const [conflict] = row.conflicts;
        const [shown] = conflict.results;
        assert.isTrue(conflict.removed);
        assert.equal(conflict.object, f.seededObject);
        assert.isEmpty(f.displayed().rows);
        f.desk.openCard({ paper: A, object: conflict.object });
        await f.settled();
        assert.isNull(f.desk.shown().card);
        const heads = (await resultHistory(f.store, conflict.object)).slice(-2);
        assert.deepEqual(
          await f.desk.settleConflict(
            row,
            conflict.object,
            choice === "result" ? shown.entry : choice,
          ),
          { kind: "saved" },
        );
        const last = (await resultHistory(f.store, conflict.object)).at(-1)!;
        assert.sameMembers(
          last.previous,
          heads.map(({ id }) => id),
        );
        const fresh = await f.store.paper(A);
        assert.isEmpty(fresh.conflicts);
        if (choice === "result")
          assert.deepEqual(fresh.rows[0].point, shown.point);
        else {
          assert.isEmpty(fresh.rows);
          assert.propertyVal(last.body, "removed", true);
          for (const [index, number] of ["0.038", "0.053"].entries()) {
            const retry = point();
            retry.values[power].value = num(number, "W");
            const before = await logText(f.env);
            const answer = await f.store.readings("Codex").submit(
              {
                ...submission([retry], "return " + index),
                dataset: f.dataset,
              },
              now(),
            );
            assert.equal(answer.kind, "refused");
            if (answer.kind === "refused")
              assert.include(
                answer.faults.map(({ reason }) => reason),
                "refused-by-user",
              );
            assert.equal(await logText(f.env), before);
          }
        }
      },
    );
  }

  it("keeps a new reading of the original values waiting after correction and removal", async function () {
    const f = await deskFixture();
    const [first] = (await submit(f.store)).readings;
    f.desk.type(await f.openCard(first.object), power, { text: "120 mW" });
    assert.deepEqual(await f.desk.save(f.currentCard()), { kind: "saved" });
    assert.deepEqual(
      (await f.store.paper(A)).rows[0].point.values[power].value,
      num("120", "mW"),
    );
    assert.deepEqual(await f.desk.remove(await f.openCard(first.object)), {
      kind: "saved",
    });
    const repeat = await submit(
      f.store,
      submission([point()], "Fresh run of the original values"),
    );
    const [waiting] = repeat.readings;
    assert.isTrue(repeat.waits);
    assert.notEqual(waiting.entry, first.entry);
    await f.settled();
    assert.isEmpty((await f.store.rows(f.dataset)).rows);
    assert.isEmpty(f.displayed().rows);
    const seen = f.displayed().toLookAt.find(({ paper }) => paper === A)!;
    assert.deepEqual(
      seen.waiting.map(({ entry }) => entry),
      [waiting.entry],
    );
    assert.deepEqual(seen.waiting[0].body.point, readingPoint(point()));
  });

  it("shows a locked result and refuses to edit, check or remove it", async function () {
    const f = await deskFixture({ locked: true });
    const object = f.seededObject!;
    const card = await f.openCard(object);
    assert.isTrue(card.locked);
    assert.isTrue(
      f.displayed().papers.find(({ paper }) => paper === A)?.locked,
    );
    assert.include(
      f.displayed().toLookAt.find(({ paper }) => paper === A)?.locked ?? [],
      object,
    );
    const before = await f.store.history(object);
    assert.isFalse(card.draft);
    assert.deepEqual(
      await f.desk.save(card),
      { kind: "refused" },
      "lock takes precedence over the missing draft",
    );
    for (const act of ["check", "remove"] as const)
      assert.deepEqual(await f.desk[act](card), { kind: "refused" });
    assert.deepEqual(await f.store.history(object), before);
    assert.isNull(f.store.failed());
  });
});
