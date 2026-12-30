import { assert } from "chai";
import {
  ENTRY_FORMAT,
  PaperInputError,
  type StoredEntry,
  type UnknownEntry,
} from "../src/modules/paperData/contract";
import {
  A,
  B,
  SNAPSHOT,
  acts,
  append,
  cleanup,
  close,
  environment,
  logText,
  open,
  point,
  prepared,
  putDatabase,
  rejection,
  resultEntry,
  savePoint,
} from "./paperDataFixtures";

describe("Paper data: unrecognized entries", function () {
  this.timeout(120_000);

  afterEach(cleanup);

  it("locks both objects when one entry ID claims two objects, including after rebuild", async function () {
    const env = await environment();
    const { store } = await prepared(env);
    const [a] = (await savePoint(store)).rows;
    const [b] = (await savePoint(store, undefined, B)).rows;
    const log = await acts(env);
    const entry = log
      .flatMap(({ entries }) => entries)
      .find(({ id }) => id === a.entry)!;
    const collision = {
      ...entry,
      object: b.object,
      previous: [b.entry],
      body: {
        ...(entry.body as object),
        paper: B,
      },
    };
    await close(store);
    await append(env, { number: log.at(-1)!.number + 1, entries: [collision] });
    const evidence = await logText(env);
    for (const rebuild of [false, true]) {
      if (rebuild) await putDatabase(env);
      const reopened = await open(env);
      const views = await Promise.all([reopened.paper(A), reopened.paper(B)]);
      assert.sameMembers(
        views.flatMap(({ locked }) => locked),
        [a.object, b.object],
        rebuild ? "rebuilt" : "replayed",
      );
      for (const [view, row] of [
        [views[0], a],
        [views[1], b],
      ] as const) {
        assert.instanceOf(
          await rejection(() =>
            reopened.saveResult({
              paper: row.paper,
              object: row.object,
              state: view.state,
              snapshot: SNAPSHOT,
              point: "removed",
            }),
          ),
          PaperInputError,
        );
      }
      assert.equal(await logText(env), evidence);
      await close(reopened);
    }
  });

  for (const problem of ["kind", "format", "body", "two-bodies"] as const) {
    it(
      "keeps, shows and locks " + problem + " across a rebuild",
      async function () {
        const env = await environment();
        const { store, dataset } = await prepared(env);
        const [row] = (await savePoint(store)).rows;
        const original = (await acts(env)).at(-1)!;
        const body = {
          paper: A,
          snapshot: SNAPSHOT,
          point: point("89", "Foreign value", "output-power", null),
          checked: true,
          doubts: [],
          readings: [],
        };
        const newResult = resultEntry(body, row.object, [row.entry]);
        const unknown: StoredEntry =
          problem === "kind"
            ? { ...newResult, kind: "future-result", body: { opaque: "保留" } }
            : problem === "format"
              ? { ...newResult, format: ENTRY_FORMAT + 1 }
              : problem === "body"
                ? { ...newResult, body: { ...body, checked: "yes" } }
                : { ...original.entries[0], body };
        await close(store);
        await append(env, { number: original.number + 1, entries: [unknown] });
        const unchanged = await logText(env);
        for (const rebuild of [false, true]) {
          if (rebuild) await putDatabase(env);
          const recovered = await open(env);
          assert.isAtLeast(recovered.notices.notUnderstood, 1);
          const entries = await recovered.history(row.object);
          const visible = entries.filter(
            (item): item is UnknownEntry => "unknown" in item,
          );
          assert.isTrue(visible.some((item) => item.unknown === problem));
          if (problem !== "two-bodies")
            assert.deepInclude(visible, { unknown: problem, stored: unknown });
          const view = await recovered.paper(A);
          assert.include(view.locked, row.object);
          for (const shown of [
            ...view.rows,
            ...(await recovered.rows(dataset)).rows,
          ]) {
            if (shown.object === row.object)
              assert.deepEqual(
                shown.point,
                row.point,
                "future body has no effect",
              );
          }
          const change = {
            paper: A,
            state: view.state,
            object: row.object,
            snapshot: SNAPSHOT,
          };
          for (const act of [
            () => recovered.check(change),
            () => recovered.saveResult({ ...change, point: "removed" }),
          ]) {
            assert.instanceOf(await rejection(act), PaperInputError);
          }
          assert.deepEqual((await acts(env)).at(-1)?.entries, [unknown]);
          assert.equal(await logText(env), unchanged);
          await close(recovered);
        }
      },
    );
  }
});
