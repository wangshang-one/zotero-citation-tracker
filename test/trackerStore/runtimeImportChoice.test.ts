/**
 * C6.6: an import that cannot be made asks the user, who alone gives the old state up.
 * An import that was given up is not offered again, so every other answer, and no
 * answer, must leave everything as it was.
 */
import { assert } from "chai";
import { defaultLocalStateRootPath } from "../../src/modules/localStateGenerationIo";
import {
  productionRuntimeEnvironment,
  startTrackerRuntime,
  stopTrackerRuntime,
} from "../../src/modules/trackerStore/runtime";
import type {
  ImportAnswer,
  ImportQuestion,
} from "../../src/modules/trackerStore/settingsContract";
import { LegacyStateError } from "../../src/modules/trackerStore/legacyImportContract";
import {
  assertImported,
  assertNothingInPlace,
  assertWritesNothing,
  DIRECT,
  EMPTY,
  onePathForTwo,
  pendingRecovery,
  type Example,
} from "../legacyImportFixtures";
import { openStore, PAPER_A } from "../trackerStoreFixtures";
import {
  assertInitial,
  cleanupRuntime,
  deferred,
  fakeLibrary,
  inert,
  running,
  settledValue,
} from "./fixtures";
import {
  importFixture,
  type ImportFixture,
  initialState,
} from "./importFixture";
import { OldGeneration } from "./oldGeneration";
import { Prompts } from "./prompts";
import { getString } from "../../src/utils/locale";
import { pluginInstance } from "../pluginInstance";

/** What an import without the old state leaves: a store with nothing in it, and its two
 * records, which name no generation. */
const WITHOUT: Example = {
  ...EMPTY,
  state: { ...EMPTY.state, generationId: null, revision: 0 },
};

describe("C6.6 an import that cannot be made", function () {
  this.timeout(120_000); // It only ends a case that hangs (runtimePass.test.ts).
  let library: ReturnType<typeof fakeLibrary>;

  beforeEach(function () {
    library = fakeLibrary();
  });

  afterEach(async function () {
    try {
      await cleanupRuntime();
    } finally {
      library.restore();
    }
  });

  /** The answers of the user, one for each question; the questions. */
  const answering = (f: ImportFixture, ...answers: ImportAnswer[]) => {
    const asked: ImportQuestion[] = [];
    f.environment.chooseImport = async (question: ImportQuestion) => {
      asked.push(question);
      const answer = answers.shift();
      assert.exists(answer, `a question too many: ${question.kind}`);
      return answer!;
    };
    return asked;
  };

  /** Each cause, how it goes away, and the question it leads to. */
  const CAUSES: {
    kind: ImportQuestion["kind"];
    cause: () => Promise<{ f: ImportFixture; mend(): void }>;
  }[] = [
    {
      kind: "refused",
      async cause() {
        const f = await importFixture(onePathForTwo());
        const good = initialState();
        const load = f.environment.loadLegacyState;
        return {
          f,
          mend: () => {
            f.environment.loadLegacyState = async () => {
              await load();
              return good;
            };
          },
        };
      },
    },
    {
      kind: "different",
      async cause() {
        const f = await importFixture();
        // Made up: no state is known that the import converts wrongly.
        f.files.worker = {
          ...DIRECT,
          compare: async (state, stored, leftOut) =>
            JSON.parse(state.payload.monitoredPapers).papers.length
              ? ["one missing"]
              : DIRECT.compare(state, stored, leftOut),
        };
        return { f, mend: () => void (f.files.worker = DIRECT) };
      },
    },
    {
      kind: "unreadable",
      async cause() {
        const f = await importFixture();
        const load = f.environment.loadLegacyState;
        f.environment.loadLegacyState = async () => {
          throw new Error("The file is damaged");
        };
        return { f, mend: () => void (f.environment.loadLegacyState = load) };
      },
    },
  ];

  for (const { kind, cause } of CAUSES) {
    // Faults: a cancel that leaves a receipt, so that nobody is asked again; one that
    // opens an empty store.
    it(`${kind}: cancel writes nothing, and the next start asks again`, async function () {
      const { f } = await cause();
      for (let start = 0; start < 2; start++) {
        const asked = answering(f, "cancel");
        await assertWritesNothing(f.files, () => inert(f));
        assert.deepEqual(
          asked.map((question) => question.kind),
          [kind],
        );
        await stopTrackerRuntime();
      }
      await assertNothingInPlace(f.files, kind);
    });

    // Faults: a store without its records, which is a loss at the next start; old files
    // that are moved or cleared; a question at every start.
    it(`${kind}: without gives an empty store and its receipt, and nobody is asked again`, async function () {
      const { f, mend } = await cause();
      const asked = answering(f, "without");
      const runtime = await running(f);
      assert.isEmpty(settledValue(runtime.projection.summaries()));
      assert.lengthOf(asked, 1);
      await stopTrackerRuntime();
      await assertImported(f.files, WITHOUT);

      mend();
      const { loads } = f;
      const again = await running(f);
      assert.isEmpty(settledValue(again.projection.summaries()));
      assert.equal(f.loads, loads, "the old state is not read any more");
      assert.lengthOf(asked, 1);
    });

    // Faults: a retry that gives the old answer again, or that never asks a second time.
    it(`${kind}: retry asks again while the cause stands, and imports when it is gone`, async function () {
      const { f, mend } = await cause();
      let asked = 0;
      f.environment.chooseImport = async () => {
        await assertNothingInPlace(f.files, "at the question");
        if (++asked === 2) mend();
        assert.isBelow(asked, 3, "the cause is gone");
        return "retry";
      };
      await assertInitial(await running(f));
      assert.equal(asked, 2);
    });
  }

  // Faults: a full disk or a store that nobody has looked at, taken for a state that can
  // be given up.
  it("asks nothing about any other failure or about a store without a record", async function () {
    const full = await importFixture();
    const never = answering(full);
    full.files.onImportStep = async (step) => {
      if (step === "before-rename") throw new Error("The disk is full");
    };
    await inert(full);
    assert.isEmpty(never);
    assert.equal(full.notices[0]?.kind, "import-failed");
    await assertNothingInPlace(full.files, "failed");
    await stopTrackerRuntime();

    const unknown = await importFixture();
    const store = await openStore(unknown.files);
    await store.write({ papers: [{ path: PAPER_A, monitored: true }] });
    await store.close();
    const asked = answering(unknown);
    await assertWritesNothing(unknown.files, () => inert(unknown));
    assert.isEmpty(asked);
    assert.deepEqual(unknown.notices, [
      { kind: "import-failed", outcome: { kind: "unrecorded-store" } },
    ]);
  });

  // Fault: a question that fails and is taken for an answer.
  it("takes a question that throws for a cancel", async function () {
    const f = await importFixture(pendingRecovery());
    for (const ask of [
      () => Promise.reject(new Error("no window")),
      () => {
        throw new Error("no window");
      },
    ]) {
      f.environment.chooseImport = ask;
      await assertWritesNothing(f.files, () => inert(f));
      await stopTrackerRuntime();
    }
  });

  // Faults: a shutdown that waits for the user; an answer that comes after it and still
  // gives the old state up.
  it("closes during the question, and ignores the answer that comes later", async function () {
    const f = await importFixture(pendingRecovery());
    const [entered, answer] = [deferred(), deferred()];
    f.environment.chooseImport = async () => {
      entered.resolve();
      await answer.promise;
      return "without";
    };
    await assertWritesNothing(f.files, async () => {
      const start = startTrackerRuntime(f.environment);
      await entered.promise;
      await stopTrackerRuntime();
      assert.equal((await start).kind, "inert");
      answer.resolve();
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    const asked = answering(f, "cancel");
    await inert(f);
    assert.lengthOf(asked, 1, "the next start asks");
  });

  // Faults: a damaged file that stops every start for good; a way out that repairs,
  // moves or deletes what a later version could still read.
  it("a damaged file of the old state: the way on, and every byte stays", async function () {
    const old = await OldGeneration.create(initialState());
    try {
      const { f } = old;
      const file = old.file("citation-state.json");
      const good = await IOUtils.read(file);
      await IOUtils.write(file, good.slice(0, good.length - 7));
      await old.remember();
      const asked = answering(f, "cancel", "without");
      await inert(f);
      await old.assertUntouched("after cancel");
      assert.isFalse(await IOUtils.exists(f.files.receipt));
      await stopTrackerRuntime();
      const runtime = await running(f);
      assert.deepEqual(
        asked.map(({ kind }) => kind),
        ["unreadable", "unreadable"],
      );
      assert.isEmpty(settledValue(runtime.projection.summaries()));
      assert.isTrue(await IOUtils.exists(f.files.receipt));
      await old.assertUntouched("after without");
    } finally {
      await stopTrackerRuntime();
      old.end();
    }
  });

  describe("the question of the plugin", function () {
    const globals = globalThis as unknown as Record<string, unknown>;
    let before: unknown;
    let dispose: () => void;
    let choose: NonNullable<ImportFixture["environment"]["chooseImport"]>;
    let prompts: Prompts | undefined;

    beforeEach(function () {
      before = globals.addon;
      globals.addon = pluginInstance();
      const production = productionRuntimeEnvironment();
      ({ dispose } = production);
      assert.isFunction(production.environment.chooseImport);
      choose = production.environment.chooseImport!.bind(
        production.environment,
      );
    });

    afterEach(function () {
      prompts?.end();
      prompts = undefined;
      dispose();
      globals.addon = before;
    });

    const refused = (reason: LegacyStateError["reason"]): ImportQuestion => ({
      kind: "refused",
      reason,
      error: new LegacyStateError(reason, "Refused"),
    });
    /** What the plugin makes of these buttons. */
    const press = async (question: ImportQuestion, ...buttons: number[]) => {
      prompts?.end();
      prompts = new Prompts((_, n) => buttons[n - 1] ?? assert.fail("again"));
      const answer = await choose(question);
      assert.lengthOf(prompts.questions, buttons.length);
      return answer;
    };

    // Faults: one click, or Enter, or a closed window, that gives everything up; buttons
    // whose numbers are exchanged; a text that does not say where the old files stay.
    it("gives the old state up only after a second yes, and cancels by default", async function () {
      for (const question of [
        refused("unknown-library"),
        { kind: "different", differences: ["one missing"] },
        { kind: "unreadable", error: new Error("The file is damaged") },
      ] satisfies ImportQuestion[]) {
        assert.equal(await press(question, 0), "retry");
        assert.equal(await press(question, 1), "cancel");
        assert.equal(await press(question, 2, 1), "cancel");
        assert.equal(await press(question, 2, 0), "without");
        const [first, second] = prompts!.questions;
        assert.equal(first.usual, 1, "Enter cancels");
        assert.equal(second.usual, 1, "Enter cancels");
        assert.isTrue(first.buttons.every((label) => !!label));
        assert.notEqual(first.text, second.text);
        assert.include(first.text, defaultLocalStateRootPath());
      }
    });

    // Faults: Try Again for a state that this version can never import; a closed window
    // that gives the old state up; Cancel that is asked about once more.
    it("offers no second try where the old version has to end its recovery", async function () {
      const cancel = getString("action-cancel");
      // By its label: which number a button has is the matter of `askUser`.
      prompts = new Prompts(({ buttons }) => buttons.indexOf(cancel));
      assert.equal(await choose(refused("recovery-pending")), "cancel");
      assert.lengthOf(prompts.questions, 1, "nothing is asked after Cancel");
      const [{ buttons, usual }] = prompts.questions;
      assert.sameMembers(
        buttons.filter((label) => label !== null),
        [cancel, getString("tracker-store-import-without")],
      );
      assert.equal(buttons[usual], cancel, "Enter cancels");
      // The one number that is Zotero's: it answers 1 for a window that is closed.
      assert.equal(buttons[1], cancel, "a closed window cancels");
    });
  });
});
