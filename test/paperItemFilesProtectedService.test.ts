import { assert } from "chai";
import type {
  PagesAnswer,
  Refusal,
  TakenAnswer,
} from "../src/modules/paperData/serviceContract";
import { duration, power } from "./paperC1Fixtures";
import { DATASET, logText, num } from "./paperDataFixtures";
import {
  live,
  point,
  scenario,
  shape,
  textOf,
} from "./paperItemFilesWireFixtures";
import { gate, latch, tool, unavailable, within } from "./paperServiceFixtures";

describe("Paper items over HTTP: what survives a reread", function () {
  this.timeout(35_000);

  afterEach(live.cleanup);

  it("honors a user check made after the service prepares a whole reread", async function () {
    const pause = gate();
    const f = await scenario((port) => ({
      ...port,
      async submit(submission, now) {
        if (submission.run === "new file in flight") await pause.hold();
        return port.submit(submission, now);
      },
    }));
    const priorPDF = await live.pdf(f.item, textOf("102"));
    const first = f.form(
      (await f.list()).pdfs,
      [{ ...priorPDF, version: "published" }],
      [point(priorPDF)],
    );
    assert.isFalse(
      tool<TakenAnswer>(await f.send("submit_readings", first)).waits,
    );
    const nextPDF = await live.pdf(f.item, textOf("38"));
    const listed = await f.list();
    assert.equal(listed.state, "to-read");
    const draft = f.form(
      listed.pdfs,
      [{ ...nextPDF, version: "published" }],
      [point(nextPDF, "38")],
      "new file in flight",
    );
    const pending = f.send("submit_readings", draft);
    void pending.catch(() => {});
    let checked;
    try {
      await pause.entered();
      const view = await f.store.paper(f.of);
      const { object } = view.rows[0];
      assert.equal(
        (await f.store.check({ paper: f.of, object, state: view.state })).kind,
        "saved",
      );
      checked = (await f.store.paper(f.of)).rows;
      assert.deepEqual(
        checked.map(({ state }) => state),
        ["checked"],
      );
    } finally {
      pause.release();
      await Promise.allSettled([pending]);
    }
    const reply = tool<TakenAnswer>(await pending);
    assert.isTrue(reply.waits);
    const after = await f.store.paper(f.of);
    assert.deepEqual(after.rows, checked);
    assert.deepEqual(
      after.waiting.map(({ entry }) => entry),
      reply.taken.map(({ id }) => id),
    );
  });

  it("refuses without writing when a PDF is trashed while the submission waits in the store", async function () {
    const busy = gate();
    const enqueued = latch();
    const f = await scenario((port) => ({
      ...port,
      submit(submission, now) {
        const queued = port.submit(submission, now);
        enqueued.release();
        return queued;
      },
    }));
    const source = await live.pdf(f.item, textOf("102"));
    const unused = await live.pdf(f.item, "Uncited second file.");
    const attachment = Zotero.Items.getByLibraryAndKey(
      f.item.libraryID,
      unused.key,
    );
    if (!attachment) assert.fail("The uncited PDF is in the library");
    const form = f.form(
      (await f.list()).pdfs,
      [{ ...source, version: "published" }],
      [point(source)],
    );
    assert.sameDeepMembers(form.seen, [shape(source), shape(unused)]);
    const canonical = unavailable(await f.read("UNKNOWN1"));
    const before = await logText(f.env);
    f.env.onStep = async (step) => {
      if (step === "before-log") await busy.hold();
    };
    const blocker = f.store.saveDataset(f.dataset, {
      ...DATASET,
      instructions: "An unrelated edit ahead of the submission",
    });
    void blocker.catch(() => {});
    const pending = f.send("submit_readings", form);
    void pending.catch(() => {});
    try {
      await busy.entered();
      await within(enqueued.pending, "submission reached the busy store");
      attachment.deleted = true;
      await attachment.saveTx();
    } finally {
      busy.release();
      await Promise.allSettled([blocker, pending]);
      delete f.env.onStep;
    }
    await blocker;
    const log = await logText(f.env);
    assert.isTrue(log.startsWith(before));
    assert.lengthOf(
      log.slice(before.length).trim().split("\n"),
      1,
      "only the act ahead of the submission was written",
    );
    assert.equal(unavailable(await pending), canonical);
    const listed = await f.list();
    assert.deepEqual(listed.pdfs.map(shape), [shape(source)]);
    assert.equal(listed.state, "to-read");
    assert.isEmpty(listed.results);
  });

  for (const protection of [
    "check",
    "correction",
    "empty field",
    "manual row",
    "taken reading",
    "removal",
    "dismissed reading",
    "dismissed addition",
    "dataset exclusion",
  ] as const)
    it(`leaves a reread waiting with a prior ${protection}`, async function () {
      const f = await scenario();
      const first = await live.pdf(
        f.item,
        textOf("102") + " Pulse duration 8 ns.",
      );
      const listed = await f.list();
      tool<PagesAnswer>(await f.read(first.key));
      const initial = f.form(
        listed.pdfs,
        [{ ...first, version: "published" }],
        [point(first)],
      );
      const receipt = tool<TakenAnswer>(
        await f.send("submit_readings", initial),
      );
      assert.isFalse(receipt.waits);
      const {
        rows: [row],
        state,
      } = await f.store.paper(f.of);
      const change = {
        paper: f.of,
        snapshot: row.snapshot,
        object: row.object,
        state,
      };
      if (protection === "check")
        assert.equal((await f.store.check(change)).kind, "saved");
      if (protection === "correction" || protection === "empty field") {
        const values = { ...row.point.values };
        if (protection === "empty field") delete values[power];
        else values[power] = { ...values[power], value: num("41", "mW") };
        assert.equal(
          (
            await f.store.saveResult({
              ...change,
              point: { ...row.point, values },
            })
          ).kind,
          "saved",
        );
      }
      if (protection === "manual row") {
        const manual = {
          ...row.point,
          name: "Manual",
          values: { [power]: { value: num("42", "mW"), place: null } },
        };
        assert.equal(
          (await f.store.saveResult({ ...change, object: null, point: manual }))
            .kind,
          "saved",
        );
      }
      if (protection === "taken reading") {
        const waiting = tool<TakenAnswer>(
          await f.send("submit_readings", {
            ...initial,
            run: "independent reading",
            points: [point(first, "73")],
          }),
        );
        assert.isTrue(waiting.waits);
        const view = await f.store.paper(f.of);
        const entry = view.waiting.find(
          ({ entry }) => entry === waiting.taken[0].id,
        )!;
        assert.isNotNull(entry.body.point);
        assert.equal(
          (
            await f.store.saveResult({
              ...change,
              object: entry.object,
              state: view.state,
              point: entry.body.point!,
            })
          ).kind,
          "saved",
        );
      }
      if (protection === "removal")
        assert.equal(
          (await f.store.saveResult({ ...change, point: "removed" })).kind,
          "saved",
        );
      if (protection === "dismissed reading")
        await f.store.dismiss([receipt.taken[0].id]);
      if (protection === "dismissed addition") {
        await f.store.saveDataset(f.dataset, {
          ...DATASET,
          extract: [power, duration],
        });
        const form = {
          ...initial,
          run: "duration",
          points: [],
          additions: [
            {
              result: row.object,
              values: {
                [duration]: {
                  value: num("8", "ns"),
                  place: point(first).values[power].place,
                },
              },
            },
          ],
        };
        const add = tool<TakenAnswer>(await f.send("submit_readings", form));
        await f.store.dismiss([add.additions![0].id]);
        await f.store.saveDataset(f.dataset, DATASET);
      }
      if (protection === "dataset exclusion")
        await f.store.setMembers(f.dataset, [
          { of: row.object, body: { state: "out" } },
        ]);

      const protectedView = async () =>
        JSON.stringify({
          rows: (await f.store.paper(f.of)).rows,
          history: await f.store.history(row.object),
          out: (await f.store.membership(f.dataset)).out,
          visible: (await f.list()).results,
        });
      const before = await protectedView();
      const second = await live.pdf(f.item, textOf("38"));
      const now = await f.list();
      assert.equal(now.state, "to-read");
      tool<PagesAnswer>(await f.read(second.key));
      const reread = f.form(
        now.pdfs,
        [{ ...second, version: "published" }],
        [point(second, "38")],
        "new publication",
      );
      const after = tool<TakenAnswer>(await f.send("submit_readings", reread));
      assert.isTrue(after.waits);
      assert.equal(await protectedView(), before);
      const log = await logText(f.env);
      assert.deepEqual(tool(await f.send("submit_readings", reread)), after);
      assert.equal(await logText(f.env), log);
      await f.store.dismiss(after.taken.map(({ id }) => id));
      assert.equal(await protectedView(), before);
      assert.notEqual((await f.list()).state, "to-read");
    });

  it("queues two clients on the same new PDF and refuses additions before and after replacement", async function () {
    const f = await scenario();
    const old = await live.pdf(f.item, textOf("102"));
    const initial = f.form(
      (await f.list()).pdfs,
      [{ ...old, version: "preprint" }],
      [point(old)],
    );
    tool<TakenAnswer>(await f.send("submit_readings", initial));
    const result = (await f.list()).results[0].id;
    const newFile = await live.pdf(f.item, textOf("38"));
    const now = await f.list();
    const whole = f.form(
      now.pdfs,
      [{ ...newFile, version: "published" }],
      [point(newFile, "38")],
      "new file",
    );
    const additions = [
      {
        result,
        values: {
          [duration]: { value: { kind: "not-reported" }, place: null },
        },
      },
    ];
    const log = await logText(f.env);
    for (const points of [[], whole.points]) {
      const answer = tool<Refusal>(
        await f.send("submit_readings", {
          ...whole,
          run: "supplement",
          points,
          additions,
        }),
        true,
      );
      if (answer.refused !== "faults") assert.fail("Expected the reread fault");
      assert.include(
        answer.faults.map(({ reason }) => reason),
        "read-again",
      );
    }
    assert.equal(await logText(f.env), log);
    const answers = await Promise.all(
      [f.key, f.other].map(async (key) =>
        tool<TakenAnswer>(await f.send("submit_readings", whole, key)),
      ),
    );
    assert.sameMembers(
      answers.map(({ waits }) => waits),
      [false, true],
    );
    const written = await logText(f.env);
    const stale = tool<Refusal>(
      await f.send("submit_readings", {
        ...whole,
        run: "supplement",
        points: [],
        additions,
        seen: now.pdfs.map(shape),
      }),
      true,
    );
    if (stale.refused !== "faults")
      assert.fail("Expected the replaced-result fault");
    assert.include(
      stale.faults.map(({ reason }) => reason),
      "no-such-result",
    );
    assert.equal(await logText(f.env), written);
  });
});
