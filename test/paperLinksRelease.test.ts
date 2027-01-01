import { assert } from "chai";
import type { SubmitAnswer } from "../src/modules/paperData/contract";
import type {
  DatasetsAnswer,
  PapersAnswer,
} from "../src/modules/paperData/serviceContract";
import { A, DATASET } from "./paperDataFixtures";
import {
  call,
  cleanupService,
  draftAt,
  gate,
  latch,
  nameOf,
  serviceFixture,
  tool,
  unavailable,
  within,
} from "./paperServiceFixtures";
import { live, pdf, title, wireLinks, words } from "./paperLinksWireFixtures";
import { keptEntries, linkedDataset } from "./paperLinksFixtures";

describe("D31 rechecks linked release over HTTP", function () {
  this.timeout(14_000);

  afterEach(async function () {
    try {
      await live.cleanup();
    } finally {
      await cleanupService();
    }
  });

  it("rechecks the key before releasing get_guide for a linked dataset", async function () {
    const pause = gate();
    const f = await serviceFixture(({ parts }) => {
      const readings = parts.readings;
      parts.readings = (client) => {
        const port = readings(client);
        return {
          ...port,
          async fields() {
            const fields = await port.fields();
            await pause.hold();
            return fields;
          },
        };
      };
    });
    const dataset = await linkedDataset(f.store);
    const pending = f.send(call("get_guide", { dataset }));
    try {
      await pause.entered();
      f.keys.revoke("Claude");
    } finally {
      pause.release();
      await Promise.allSettled([pending]);
    }
    const answer = await pending;
    assert.equal(answer.status, 401);
    assert.isEmpty(answer.body);
  });

  it("rechecks links before releasing counts assembled from an older dataset read", async function () {
    const pause = gate();
    let armed = false;
    const f = await wireLinks((port) => ({
      ...port,
      async datasets() {
        const captured = await port.datasets();
        if (armed) await pause.hold();
        return captured;
      },
    }));
    const count = (response: Awaited<ReturnType<typeof f.sendUnscoped>>) =>
      tool<DatasetsAnswer>(response).datasets.find(({ id }) => id === f.dataset)
        ?.papers;
    assert.equal(count(await f.sendUnscoped("list_papers")), 1);

    armed = true;
    const pending = f.sendUnscoped("list_papers");
    void pending.catch(() => {});
    try {
      await pause.entered();
      assert.equal(
        await f.store.setMembers(f.dataset, [], undefined, {
          collections: [],
        }),
        "saved",
      );
    } finally {
      pause.release();
      await Promise.allSettled([pending]);
    }
    assert.equal(count(await pending), 0);
    assert.isEmpty(await keptEntries(f.env));
  });

  for (const toolName of ["list papers", "read a page"] as const) {
    it(`rechecks link authority after waiting to ${toolName}`, async function () {
      const f = await wireLinks();
      const absent = unavailable(await f.read("UNKNOWN1"));
      const pause = gate();
      const page = toolName === "read a page";
      let hashes = 0;
      f.state.beforeHash = async (path) => {
        if (path === A) hashes++;
      };
      if (page) assert.include((await f.read()).body, words);
      else
        assert.lengthOf(
          tool<PapersAnswer>(await f.send("list_papers")).papers,
          1,
        );
      assert.isAtLeast(hashes, 2);
      const lastHash = hashes;
      hashes = 0;
      f.state.beforeHash = async (path) => {
        if (path !== A) return;
        if (++hashes !== lastHash) return;
        await pause.hold();
      };
      const before = await f.log();
      const pending = page ? f.read() : f.send("list_papers");
      void pending.catch(() => {});
      try {
        await pause.entered();
        if (page) f.state.members = [];
        else
          await f.store.setMembers(f.dataset, [], undefined, {
            collections: [],
          });
      } finally {
        pause.release();
        await Promise.allSettled([pending]);
      }
      const response = await pending;
      if (page) {
        assert.deepEqual(unavailable(response), absent);
        assert.notInclude(response.body, words);
        assert.equal(await f.log(), before);
      } else {
        assert.isEmpty(tool<PapersAnswer>(response).papers);
        assert.notInclude(response.body, title);
      }
      assert.isEmpty(await keptEntries(f.env));
    });
  }

  it("rechecks the paper's collection in the serialized submission act", async function () {
    const entered = latch();
    const busy = gate();
    let outcome: SubmitAnswer | undefined;
    const f = await wireLinks((port) => ({
      ...port,
      async submit(input, now) {
        const pending = port.submit(input, now);
        entered.release();
        outcome = await pending;
        return outcome;
      },
    }));
    const draft = draftAt(await f.guide(), nameOf(A), pdf, "102");
    const absent = unavailable(await f.read("UNKNOWN1"));
    f.env.onStep = async (step) => {
      if (step === "before-log") await busy.hold();
    };
    const blocker = f.store.saveDataset(null, {
      ...DATASET,
      name: "Unrelated queued dataset",
    });
    const pending = f.send("submit_readings", draft);
    void blocker.catch(() => {});
    void pending.catch(() => {});
    try {
      await busy.entered();
      await within(entered.pending, "request queued its own act");
      f.state.members = [];
    } finally {
      busy.release();
      await Promise.allSettled([blocker, pending]);
      delete f.env.onStep;
    }
    await blocker;
    assert.deepEqual(outcome, {
      kind: "refused",
      faults: [{ point: null, field: null, reason: "not-a-member" }],
    });
    assert.deepEqual(unavailable(await pending), absent);
    assert.isEmpty((await f.store.paper(A)).rows);
    assert.isEmpty(await keptEntries(f.env));
  });

  it("withholds submission faults if the linked paper moves before the answer leaves", async function () {
    const pause = gate();
    let outcome: SubmitAnswer | undefined;
    const f = await wireLinks((port) => ({
      ...port,
      async submit(input, now) {
        outcome = await port.submit(input, now);
        await pause.hold();
        return outcome;
      },
    }));
    const draft = draftAt(await f.guide(), nameOf(A), pdf, "102");
    draft.points[0].values["output-power"].place!.page = 2;
    const absent = unavailable(await f.read("UNKNOWN1"));
    const before = await f.log();
    const pending = f.send("submit_readings", draft);
    void pending.catch(() => {});
    try {
      await pause.entered();
      assert.deepInclude(outcome, { kind: "refused" });
      if (outcome?.kind === "refused")
        assert.deepInclude(outcome.faults, {
          point: 0,
          field: "output-power",
          reason: "no-such-page",
        });
      f.state.members = [];
    } finally {
      pause.release();
      await Promise.allSettled([pending]);
    }
    assert.deepEqual(unavailable(await pending), absent);
    assert.equal(await f.log(), before);
  });

  it("rechecks committed submission releases after the user takes out the kept paper", async function () {
    const pause = gate();
    let outcome: SubmitAnswer | undefined;
    const f = await wireLinks((port) => ({
      ...port,
      async submit(input, now) {
        outcome = await port.submit(input, now);
        await pause.hold();
        return outcome;
      },
    }));
    const draft = draftAt(await f.guide(), nameOf(A), pdf, "102");
    const absent = unavailable(await f.read("UNKNOWN1"));
    const pending = f.send("submit_readings", draft);
    void pending.catch(() => {});
    try {
      await pause.entered();
      assert.deepInclude(outcome, { kind: "taken" });
      assert.lengthOf(await keptEntries(f.env), 1);
      assert.equal(
        await f.store.setMembers(f.dataset, [
          { of: A, body: { state: "out" } },
        ]),
        "saved",
      );
    } finally {
      pause.release();
      await Promise.allSettled([pending]);
    }
    assert.deepEqual(unavailable(await pending), absent);
    assert.lengthOf(
      (await f.store.paper(A)).rows,
      1,
      "the acknowledged store act is retained",
    );
  });
});
