/**
 * A paper whose old histories are of two works, after its import: the check of the plugin
 * itself, with the lookup of the DOI. What is left out, and what the user is told, is in
 * legacyConversion.test.ts, legacyImport.test.ts and legacyUpgrade.test.ts.
 */
import { assert } from "chai";
import { fetchItemCitationCheck } from "../../src/modules/doi";
import { oldState, TWO_ENTRIES, TWO_WORKS } from "../legacyImportFixtures";
import { pluginInstance } from "../pluginInstance";
import { PAPER_A } from "../trackerStoreFixtures";
import {
  a,
  assertFresh,
  assertView,
  citingWork,
  cleanupRuntime,
  fakeCitingService,
  fakeItem,
  fakeLibrary,
  running,
  settledValue,
} from "./fixtures";
import { importFixture } from "./importFixture";
import { Prompts } from "./prompts";

describe("the next check of a paper whose histories were left out", function () {
  this.timeout(120_000); // It only ends a case that hangs (runtimePass.test.ts).
  let library: ReturnType<typeof fakeLibrary>;
  let endService: (() => void) | undefined;
  let prompts: Prompts;
  const globals = globalThis as unknown as Record<string, unknown>;
  let addonBefore: unknown;

  beforeEach(function () {
    addonBefore = globals.addon;
    globals.addon = pluginInstance();
    prompts = new Prompts(() => assert.fail("Unexpected question"));
    library = fakeLibrary();
  });

  afterEach(async function () {
    prompts.end();
    try {
      await cleanupRuntime();
    } finally {
      endService?.();
      endService = undefined;
      library.restore();
      globals.addon = addonBefore;
    }
  });

  for (const [name, { state }] of [
    ["one here and one synchronized", TWO_WORKS],
    ["both here in the first format", TWO_ENTRIES],
  ] as const)
    // Faults: a coverage that is taken over and names one of the two works, so that the
    // DOI is not looked up; an old history that refuses the work of the DOI; citations
    // that remind although they were there before; a paper that never reminds again.
    it(`takes the work of its DOI, and only what comes later reminds: ${name}`, async function () {
      const f = await importFixture(state);
      const runtime = await running(f);
      assert.lengthOf(prompts.alerts, 1, "told before the check");
      const before = settledValue(runtime.projection.summary(PAPER_A))!;
      assert.isTrue(before.monitored, "monitored as before");
      assert.isNull(before.lastCheck, "never checked");
      await assertView(runtime, PAPER_A, 0, [], []);

      // W9001 and W9011 were the works of the old histories. W2 was unread here in both
      // examples, W5 only in the synchronized history; the first format has no W5.
      const asked: string[] = [];
      const citing = ["W1", "W2", "W5", "W9"];
      endService = await fakeCitingService(
        f,
        (seed) => {
          asked.push(seed);
          return citing.map((work) => citingWork(work));
        },
        (doi) => {
          asked.push(doi);
          return "W9021";
        },
      );
      const item = fakeItem(a);
      const first = await fetchItemCitationCheck(item);
      assert.deepEqual(asked, [a.doi, "W9021"]);
      assert.isTrue(first!.citationCheck.baselineCreated);
      assert.isEmpty(first!.citationCheck.newWorkIds, "nothing reminds");
      await assertView(runtime, PAPER_A, 0, [], ["W1", "W2", "W5", "W9"]);
      const { seed } = settledValue(runtime.projection.summary(PAPER_A))!;
      assert.equal(seed, "W9021");

      citing.push("W10");
      const second = await fetchItemCitationCheck(item);
      assert.deepEqual(second!.citationCheck.newWorkIds, ["W10"]);
      await assertView(
        runtime,
        PAPER_A,
        1,
        ["W10"],
        ["W1", "W10", "W2", "W5", "W9"],
      );
      await assertFresh(f, runtime);
    });

  // Fault: a count that is given as a number, into which Zotero's language puts a
  // separator, so that it reads like another one.
  it("says a number above a thousand in plain digits", async function () {
    const papers = Array.from({ length: 1234 }, (_, i) => ({
      libraryID: 8,
      key: `GRPP${2000 + i}`.replace(/[01]/g, (d) => "XY"[Number(d)]),
      addedAt: "2026-06-01T00:00:00.000Z",
    }));
    await running(await importFixture(oldState({ papers })));
    assert.lengthOf(prompts.alerts, 1);
    const text = prompts.alerts[0].replace(/[\u2068\u2069]/g, "");
    assert.include(text, " on papers 1234, on collections 0.");
  });
});
