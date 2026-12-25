import { assert } from "chai";
import { config } from "../../package.json";
import {
  runAutomaticCitationCheck,
  startAutomaticCitationChecks,
  stopAutomaticCitationChecks,
} from "../../src/modules/automaticCheck";
import {
  automaticCheckTargetId,
  parseAutomaticCheckRecoveryState,
  recordAutomaticCheckFailure,
  serializeAutomaticCheckRecoveryState,
} from "../../src/modules/automaticCheckRecovery";
import {
  getCitationAvailability,
  recordCitationCoverageSuccess,
  recordCitationCoverageUnavailable,
} from "../../src/modules/citationCoverageState";
import { invalidateEffectiveMonitoringIndex } from "../../src/modules/effectiveMonitoring";
import { OpenAlexRequestError } from "../../src/modules/openalex";
import { stopTrackerRuntime } from "../../src/modules/trackerStore/runtime";
import { day, oldState, supported } from "../legacyImportFixtures";
import { PAPER_A, PAPER_B } from "../trackerStoreFixtures";
import { oldestCheckFirst, randomOrder } from "./checkOrder";
import {
  a,
  assertFresh,
  b,
  cleanupRuntime,
  citingWork,
  fakeCitingService,
  fakeLibrary,
  fixture,
  pause,
  pendingPrevious,
  running,
  settledValue,
} from "./fixtures";
import { pluginInstance } from "../pluginInstance";

describe("store scheduler failure and coverage eligibility", function () {
  this.timeout(30000);
  let library: ReturnType<typeof fakeLibrary>;
  let restoreService: (() => void) | undefined;
  let originalTimer: typeof setTimeout;
  let delays: number[];
  const globals = globalThis as unknown as Record<string, unknown>;
  let previousAddon: unknown;
  let previousToolkit: unknown;
  const pref = (name: string) => config.prefsPrefix + "." + name;
  let idA: string;
  let idB: string;
  const recovery = () =>
    parseAutomaticCheckRecoveryState(
      String(library.prefs.get(pref("autoCheckRecoveryState")) ?? ""),
    );

  beforeEach(function () {
    oldestCheckFirst();
    idA = automaticCheckTargetId(1, a.key);
    idB = automaticCheckTargetId(1, b.key);
    library = fakeLibrary();
    library.prefs.set(pref("checkMode"), "automatic");
    library.prefs.set(pref("autoCheckIntervalHours"), 24);
    previousAddon = globals.addon;
    previousToolkit = globals.ztoolkit;
    const instance = pluginInstance()!;
    globals.addon = instance;
    // Completion warnings need a toolkit but must not open a real notification.
    const toolkit = Object.create(instance.data.ztoolkit);
    Object.defineProperty(toolkit, "ProgressWindow", {
      value: class {
        createLine() {
          return this;
        }
        show() {}
      },
    });
    globals.ztoolkit = toolkit;
    originalTimer = globalThis.setTimeout;
    delays = [];
    globalThis.setTimeout = ((
      callback: Parameters<typeof setTimeout>[0],
      delay?: number,
      ...args: (void | undefined)[]
    ) => {
      // Each transaction of the store has a limit of 15 s too, and ends its timer with
      // it. It is known by the function that asks. Every timer of the scheduler counts,
      // also one that is replaced: a poll would end and begin such timers.
      const caller = new Error().stack?.split("\n")[1] ?? "";
      if (
        delay !== undefined &&
        delay >= 15000 &&
        !caller.startsWith("executeBounded")
      )
        delays.push(delay);
      return originalTimer(callback, delay, ...args);
    }) as typeof setTimeout;
  });

  afterEach(async function () {
    randomOrder();
    try {
      await stopAutomaticCitationChecks();
      await cleanupRuntime();
    } finally {
      restoreService?.();
      restoreService = undefined;
      globalThis.setTimeout = originalTimer;
      globals.addon = previousAddon;
      globals.ztoolkit = previousToolkit;
      library.restore();
    }
  });

  async function targets(withHistory = true) {
    const f = await fixture(
      oldState({
        papers: [a, b].map((item) => ({
          libraryID: 1,
          key: item.key,
          addedAt: day(1),
        })),
        histories: withHistory
          ? [a, b].map((item, index) => ({
              libraryID: 1,
              key: item.key,
              seed: `W900${index + 1}`,
              start: day(1),
              check: day(index + 2),
              read: ["W1"],
              unread: [],
            }))
          : [],
        coverage: [a, b].map((item, index) => ({
          libraryID: 1,
          key: item.key,
          ...supported(item.doi, `W900${index + 1}`, day(2)),
        })),
      }),
    );
    f.files.time = Date.now();
    const runtime = await running(f);
    invalidateEffectiveMonitoringIndex();
    return { f, runtime };
  }

  it("an incomplete first check remains eligible with the first retry backoff", async function () {
    const { f, runtime } = await targets(false);
    restoreService = await fakeCitingService(f, () => [citingWork("W1")]);
    const request = Zotero.HTTP.request;
    Zotero.HTTP.request = (async (...args: Parameters<typeof request>) => {
      const response = await request(...args);
      if (decodeURIComponent(args[1]).includes("cites:W9001"))
        response.response.meta.count = 2;
      return response;
    }) as typeof request;
    const before = Date.now();
    const summary = await runAutomaticCitationCheck(false, [idA]);
    assert.isNull(
      settledValue(runtime.projection.summary(PAPER_A))?.lastCheck,
      "runtime.projection.summary(PAPER_A)?.lastCheck must be null",
    );
    const pending = recovery().pending[idA];
    assert.equal(
      pending?.status,
      "retry-pending",
      'pending?.status must equal "retry-pending"',
    );
    assert.equal(pending.attemptCount, 1, "pending.attemptCount must equal 1");
    assert.isAtLeast(
      Date.parse(pending.nextAttemptAt!),
      before + 5 * 60000,
      "Expected isAtLeast for Date.parse(pending.nextAttemptAt!), before + 5 * 60000",
    );
    assert.isAtMost(
      Date.parse(pending.nextAttemptAt!),
      Date.now() + 5 * 60000,
      "Expected isAtMost for Date.parse(pending.nextAttemptAt!), Date.now() + 5 * 60000",
    );
    assert.isUndefined(
      recovery().pending[idB],
      "recovery().pending[idB] must be undefined",
    );
    assert.equal(summary?.checked, 0, "no check result was recorded");
    assert.equal(
      summary?.failures,
      1,
      "the incomplete attempt is reported as a failure",
    );
  });

  it("a store stop leaves untouched due papers eligible after recovery", async function () {
    const { f, runtime } = await targets();
    const requested: string[] = [];
    restoreService = await fakeCitingService(f, (seed) => {
      requested.push(seed);
      return [citingWork("W1")];
    });
    f.files.onStep = async (step) => {
      if (step === "before-log") throw new Error("store stopped");
    };
    await runAutomaticCitationCheck();
    assert.isTrue(runtime.stopped, "runtime.stopped must be true");
    assert.deepEqual(requested, ["W9001"], 'requested must match ["W9001"]');
    assert.isUndefined(
      recovery().pending[idB],
      "recovery().pending[idB] must be undefined",
    );
    await stopTrackerRuntime();
    f.files.onStep = undefined;
    const reopened = await running(f);
    invalidateEffectiveMonitoringIndex();
    await runAutomaticCitationCheck();
    assert.include(
      requested.slice(1),
      "W9002",
      'requested.slice(1) must include "W9002"',
    );
    assert.notEqual(
      settledValue(reopened.projection.summary(PAPER_B))?.lastCheck?.at,
      day(3),
      "Expected notEqual for reopened.projection.summary(PAPER_B)?.lastCheck?.at, day(3)",
    );
  });

  it("a check-wide authentication failure pauses once without marking untouched targets failed", async function () {
    const { f, runtime } = await targets();
    const requested: string[] = [];
    restoreService = await fakeCitingService(f, (seed) => {
      requested.push(seed);
      throw new OpenAlexRequestError("authentication", 401);
    });
    const result = await runAutomaticCitationCheck();
    assert.equal(result?.failures, 1, "result?.failures must equal 1");
    assert.deepEqual(requested, ["W9001"], 'requested must match ["W9001"]');
    assert.equal(
      recovery().pending[idA]?.status,
      "action-required",
      'recovery().pending[idA]?.status must equal "action-required"',
    );
    assert.isUndefined(
      recovery().pending[idB],
      "recovery().pending[idB] must be undefined",
    );
    assert.equal(
      settledValue(runtime.projection.summary(PAPER_B))?.lastCheck?.at,
      day(3),
      "runtime.projection.summary(PAPER_B)?.lastCheck?.at must equal day(3)",
    );
    assert.isEmpty(
      delays,
      "no normal-pass timer while authentication requires action",
    );
  });

  it("a rate-limited pass schedules one retry without failing untouched targets", async function () {
    const { f, runtime } = await targets();
    const requested: string[] = [];
    const retryMs = 5 * 60 * 1000;
    restoreService = await fakeCitingService(f, (seed) => {
      requested.push(seed);
      throw new OpenAlexRequestError("rate-limit", 429, retryMs);
    });
    const before = Date.now();
    const result = await runAutomaticCitationCheck();
    assert.equal(result?.failures, 1, "result?.failures must equal 1");
    assert.deepEqual(requested, ["W9001"], 'requested must match ["W9001"]');
    assert.isUndefined(
      recovery().pending[idB],
      "recovery().pending[idB] must be undefined",
    );
    assert.equal(
      settledValue(runtime.projection.summary(PAPER_B))?.lastCheck?.at,
      day(3),
      "runtime.projection.summary(PAPER_B)?.lastCheck?.at must equal day(3)",
    );
    const pending = recovery().pending[idA];
    assert.equal(
      pending?.status,
      "retry-pending",
      'pending?.status must equal "retry-pending"',
    );
    assert.isAtLeast(
      Date.parse(pending.nextAttemptAt!),
      before + retryMs,
      "Expected isAtLeast for Date.parse(pending.nextAttemptAt!), before + retryMs",
    );
    assert.isAtMost(
      Date.parse(pending.nextAttemptAt!),
      Date.now() + retryMs,
      "Expected isAtMost for Date.parse(pending.nextAttemptAt!), Date.now() + retryMs",
    );
    assert.lengthOf(
      delays,
      1,
      "one scheduler retry rather than polling untouched papers",
    );
    assert.isAtLeast(
      delays[0],
      retryMs - 1000,
      "Expected isAtLeast for delays[0], retryMs - 1000",
    );
    assert.isAtMost(
      delays[0],
      retryMs,
      "Expected isAtMost for delays[0], retryMs",
    );
  });

  it("coverage exclusions do not make a paper due and the wake is the not-found recheck date", async function () {
    const { f, runtime } = await targets(false);
    const now = Date.now();
    const recheck = new Date(now + 7 * 86400000).toISOString();
    const original = library.items[0].getField;
    library.items[0].getField = ((name: string) =>
      name === "DOI"
        ? ""
        : original.call(library.items[0], name)) as typeof original;
    await runtime.write({
      papers: [
        {
          path: PAPER_B,
          coverage: {
            source: "openalex",
            identifier: b.doi,
            status: "temporarily-unavailable",
            reason: "openalex-not-found",
            assessedAt: new Date(now - 23 * 86400000).toISOString(),
            nextRecheckAt: recheck,
          },
        },
      ],
    });
    restoreService = await fakeCitingService(f, () => {
      throw new Error("excluded paper must not be requested");
    });
    delays.length = 0;
    startAutomaticCitationChecks();
    // Long platform timers may be capped; a wake can be earlier for that
    // reason, but it must not poll excluded papers every startup delay.
    assert.lengthOf(delays, 1, "Expected lengthOf for delays, 1");
    assert.isAbove(
      delays[0],
      24 * 3600000,
      "Expected isAbove for delays[0], 24 * 3600000",
    );
    assert.isAtMost(
      delays[0],
      Date.parse(recheck) - now,
      "Expected isAtMost for delays[0], Date.parse(recheck) - now",
    );
    assert.isUndefined(
      await runAutomaticCitationCheck(),
      "neither excluded paper is due",
    );
    assert.isEmpty(
      Object.keys(recovery().pending),
      "Object.keys(recovery().pending) must be empty",
    );
  });

  it("T4 overdue recovery retries for excluded papers cannot shorten the coverage wake", async function () {
    const { f, runtime } = await targets();
    const now = Date.now();
    const assessed = new Date(now - 23 * 86400000).toISOString();
    const recheck = now + 7 * 86400000;
    // Persist real recovery records from prior failures, as on a restart.
    let state = recovery();
    for (const id of [idA, idB])
      state = recordAutomaticCheckFailure(state, id, "server", now - 3600000);
    library.prefs.set(
      pref("autoCheckRecoveryState"),
      serializeAutomaticCheckRecoveryState(state),
    );
    const original = library.items[0].getField;
    library.items[0].getField = ((name: string) =>
      name === "DOI"
        ? ""
        : original.call(library.items[0], name)) as typeof original;
    await runtime.write({
      papers: [
        {
          path: PAPER_B,
          coverage: {
            source: "openalex",
            identifier: b.doi,
            status: "temporarily-unavailable",
            reason: "openalex-not-found",
            assessedAt: assessed,
            nextRecheckAt: new Date(recheck).toISOString(),
          },
        },
      ],
    });
    restoreService = await fakeCitingService(f, () => {
      throw new Error("excluded retry requested");
    });
    delays.length = 0;
    startAutomaticCitationChecks();
    assert.lengthOf(delays, 1, "Expected lengthOf for delays, 1");
    assert.isAbove(
      delays[0],
      24 * 3600000,
      "Expected isAbove for delays[0], 24 * 3600000",
    );
    assert.isAtMost(
      delays[0],
      recheck - now,
      "Expected isAtMost for delays[0], recheck - now",
    );
    delays.length = 0;
    assert.isUndefined(
      await runAutomaticCitationCheck(),
      "await runAutomaticCitationCheck() must be undefined",
    );
    assert.lengthOf(delays, 1, "Expected lengthOf for delays, 1");
    assert.isAbove(
      delays[0],
      24 * 3600000,
      "a no-work pass must not enter a 15-second retry loop",
    );
  });

  it("coverage writers publish unavailable and supported records to the durable store", async function () {
    const { f, runtime } = await targets();
    const assessed = new Date().toISOString();
    const gate = pause(f, "before-log");
    const pending = recordCitationCoverageUnavailable(
      library.items[0],
      "openalex-not-found",
      assessed,
    );
    try {
      await Promise.race([
        gate.entered,
        pending.then(() => {
          throw new Error(
            "coverage returned without reaching its store transaction",
          );
        }),
      ]);
      assert.propertyVal(
        getCitationAvailability(library.items[0]),
        "kind",
        "available",
        "coverage stays authoritative until the write resolves",
      );
      assert.propertyVal(
        pendingPrevious(runtime.projection.summary(PAPER_A))?.coverage,
        "status",
        "supported",
        "pending summary retains the previously supported coverage",
      );
    } finally {
      gate.release();
      await pending.catch(() => undefined);
    }
    const unavailable = await pending;
    assert.equal(
      unavailable.nextRecheckAt,
      new Date(Date.parse(assessed) + 30 * 86400000).toISOString(),
      "unavailable.nextRecheckAt must equal new Date(Date.parse(assessed) + 30 * 86400000).toISOString()",
    );
    assert.propertyVal(
      getCitationAvailability(library.items[0]),
      "kind",
      "not-found",
      'Expected propertyVal for getCitationAvailability(library.items[0]), "kind", "not-found"',
    );
    assert.deepInclude(
      settledValue(runtime.projection.summary(PAPER_A))?.coverage,
      {
        status: "temporarily-unavailable",
        nextRecheckAt: unavailable.nextRecheckAt,
      },
      'Expected deepInclude for runtime.projection.summary(PAPER_A)?.coverage, { status: "temporarily-unavailable", nextRecheckAt: unavailable.nextRecheckAt, }',
    );
    await assertFresh(f, runtime);
    const success = await recordCitationCoverageSuccess(
      library.items[0],
      "W9001",
      new Date(Date.parse(assessed) + 1000).toISOString(),
    );
    assert.equal(
      success.status,
      "supported",
      'success.status must equal "supported"',
    );
    assert.propertyVal(
      getCitationAvailability(library.items[0]),
      "kind",
      "available",
      'Expected propertyVal for getCitationAvailability(library.items[0]), "kind", "available"',
    );
    assert.deepInclude(
      settledValue(runtime.projection.summary(PAPER_A))?.coverage,
      {
        status: "supported",
        seedOpenAlexId: "W9001",
      },
      'Expected deepInclude for runtime.projection.summary(PAPER_A)?.coverage, { status: "supported", seedOpenAlexId: "W9001", }',
    );
    assert.isUndefined(
      settledValue(runtime.projection.summary(PAPER_A))?.coverage
        ?.nextRecheckAt,
      "runtime.projection.summary(PAPER_A)?.coverage?.nextRecheckAt must be undefined",
    );
    await assertFresh(f, runtime);
  });
});
