import { assert } from "chai";
import * as scheduler from "../../src/modules/automaticCheck";
import { currentAutomaticCheckPause } from "../../src/modules/automaticCheckPause";
import {
  automaticCheckTargetId,
  recordAutomaticCheckFailure,
  serializeAutomaticCheckRecoveryState,
} from "../../src/modules/automaticCheckRecovery";
import { config } from "../../package.json";
import { getString } from "../../src/utils/locale";
import {
  clearOpenAlexRequestAdmission,
  OpenAlexRequestError,
  openAlexErrorMessage,
  requestOpenAlexRelationshipData,
} from "../../src/modules/openalex";
import {
  currentOpenAlexHealth,
  refreshOpenAlexHealth,
  startOpenAlexHealthMonitoring,
  stopOpenAlexHealthMonitoring,
  restartOpenAlexHealthMonitoring,
  subscribeOpenAlexHealth,
} from "../../src/modules/openAlexHealth";
import { saveOpenAlexFailedState } from "../../src/modules/openAlexConnectionState";
import { registerPrefsScripts } from "../../src/modules/preferenceScript";
import {
  clearOpenAlexCredentialCache,
  setOpenAlexApiKey,
} from "../../src/modules/openAlexCredentialStore";
import { fetchItemCitationCheck } from "../../src/modules/doi";
import { recordCitationCheckError } from "../../src/modules/citationCheckDiagnostics";
import { refreshCitationFromView } from "../../src/modules/citationViewChecks";
import { createZoteroAbortController } from "../../src/modules/zoteroRuntime";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../../src/modules/resultsDialog";
import { invalidateEffectiveMonitoringIndex } from "../../src/modules/effectiveMonitoring";
import type { PaperSummary } from "../../src/modules/trackerStore/contract";
import { day, supported } from "../legacyImportFixtures";
import { check, PAPER_A, PAPER_B } from "../trackerStoreFixtures";
import { pluginInstance } from "../pluginInstance";
import { oldestCheckFirst, randomOrder } from "./checkOrder";
import {
  a,
  b,
  cleanupRuntime,
  citingWork,
  deferred,
  fakeCitingService,
  fakeLibrary,
  holdCoordinatorTurn,
  fixture,
  emptyFixture,
  openCenter,
  publicationCases,
  type PublicationDrivers,
  running,
  settledValue,
  checkSettled,
  type PollResult,
} from "./fixtures";
import { observeCommandAlerts, registerFixtureItemMenu } from "./menuFixture";

const effectCases = publicationCases("wake");

// Synthetic OpenAlex responses and errors establish internal scheduling only.
// Real response and error compatibility remains unverified (Real dependencies).
// Single calculation used by the real timer. Each wake is the first time
// that reason's own prerequisites are fulfilled (including coverage and
// paper retry eligibility); an absent time is an ineligible reason.
type AutomaticWakeReason = "due" | "paper-retry" | "soon" | "health";
type AutomaticCheckPause =
  | { kind: "rate-limit"; until: number }
  | { kind: "authentication"; retryAt?: number };
interface Wake {
  reason: AutomaticWakeReason;
  at: number | undefined;
}
type RequestGate = (
  pause: AutomaticCheckPause | undefined,
  now: number,
) => boolean;
type NextWake = (
  wakes: readonly Wake[],
  pause: AutomaticCheckPause | undefined,
  now: number,
) => number | undefined;
function nextWake(): NextWake {
  const fn = (scheduler as unknown as { nextAutomaticWakeAt: NextWake })
    .nextAutomaticWakeAt;
  assert.isFunction(fn, "the single production next-wake decision");
  return fn;
}

function requestGate(): RequestGate {
  const gate = (
    scheduler as unknown as { automaticRequestAllowed: RequestGate }
  ).automaticRequestAllowed;
  assert.isFunction(gate, "the production automatic request gate");
  return gate;
}

function recordPause(pause: AutomaticCheckPause): void {
  const record = (
    scheduler as unknown as {
      recordAutomaticCheckPause: (pause: AutomaticCheckPause) => void;
    }
  ).recordAutomaticCheckPause;
  assert.isFunction(record, "shared production check-wide pause setter");
  record(pause);
}
const reasons: AutomaticWakeReason[] = ["due", "paper-retry", "soon", "health"];
const now = Date.parse("2026-12-21T00:00:00Z");
const pauseTime = now + 5 * 60000;

const pauses: readonly [string, AutomaticCheckPause | undefined][] = [
  ["none", undefined],
  ["rate-limit", { kind: "rate-limit", until: pauseTime }],
  ["authentication with retry", { kind: "authentication", retryAt: pauseTime }],
  ["authentication until credential change", { kind: "authentication" }],
];
const idA = automaticCheckTargetId(1, a.key);
const idB = automaticCheckTargetId(1, b.key);

describe("T4 scheduler", function () {
  beforeEach(oldestCheckFirst);

  afterEach(randomOrder);

  describe("automatic wake decision", function () {
    for (const reason of reasons) {
      for (const [label, pause] of pauses) {
        it(`${reason} wake under ${label}`, function () {
          const decide = nextWake();
          const gate = requestGate();
          assert.equal(
            gate(pause, now),
            !pause,
            "gate(pause, now) must equal !pause",
          );
          assert.equal(
            gate(pause, pauseTime),
            !pause ||
              pause.kind === "rate-limit" ||
              pause.retryAt === pauseTime,
            'gate(pause, pauseTime) must equal !pause || pause.kind === "rate-limit" || pause.retryAt === pauseTime',
          );
          for (const at of [
            now - 60000,
            now,
            now + 60000,
            pauseTime + 60000,
            undefined,
          ]) {
            const deadline =
              pause?.kind === "rate-limit" ? pause.until : pause?.retryAt;
            const expected =
              at === undefined || (pause && deadline === undefined)
                ? undefined
                : Math.max(now, at, deadline ?? now);
            assert.equal(
              decide([{ reason, at }], pause, now),
              expected,
              "decide([{ reason, at }], pause, now) must equal expected",
            );
          }
          const wakes = reasons.map((kind) => ({
            reason: kind,
            at: kind === reason ? now - 1 : pauseTime + 60000,
          }));
          const deadline =
            pause?.kind === "rate-limit" ? pause.until : pause?.retryAt;
          assert.equal(
            decide(wakes, pause, now),
            pause && deadline === undefined ? undefined : (deadline ?? now),
            "decide(wakes, pause, now) must equal pause && deadline === undefined ? undefined : (deadline ?? now)",
          );
          assert.isUndefined(decide([], pause, now), "no work can remain idle");
        });
      }
    }
  });

  describe("real automatic request admission", function () {
    this.timeout(30000);
    const pref = (name: string) => config.prefsPrefix + "." + name;
    let library: ReturnType<typeof fakeLibrary>;
    let restore: (() => void) | undefined;
    let originalNow: typeof Date.now;
    let originalTimeout: typeof setTimeout;
    let originalClear: typeof clearTimeout;
    let clock: number;
    let timers: Map<
      ReturnType<typeof setTimeout>,
      { at: number; callback: () => void }
    >;
    let previousToolkit: unknown;
    let previousAddon: unknown;
    let progressLines: string[];
    const globals = globalThis as unknown as Record<string, unknown>;

    beforeEach(function () {
      library = fakeLibrary();
      library.prefs.set(pref("checkMode"), "automatic");
      library.prefs.set(pref("autoCheckIntervalHours"), 24);
      originalNow = Date.now;
      originalTimeout = setTimeout;
      originalClear = clearTimeout;
      clock = now;
      Date.now = () => clock;
      timers = new Map();
      // Leave short native/request yielding timers alone. Capture every
      // scheduler-length timer, and retain callbacks even if later cancelled.
      globalThis.setTimeout = ((
        callback: () => void,
        delay = 0,
        ...args: []
      ) => {
        if (delay < 1000) return originalTimeout(callback, delay, ...args);
        const id = originalTimeout(() => {}, 2147483647);
        timers.set(id, { at: clock + delay, callback });
        return id;
      }) as typeof setTimeout;
      globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
        timers.delete(id);
        originalClear(id);
      }) as typeof clearTimeout;
      previousAddon = globals.addon;
      previousToolkit = globals.ztoolkit;
      const instance = pluginInstance()!;
      globals.addon = instance;
      progressLines = [];
      const toolkit = Object.create(instance.data.ztoolkit);
      Object.defineProperty(toolkit, "ProgressWindow", {
        value: class {
          createLine(line: { text: string }) {
            progressLines.push(line.text);
            return this;
          }
          show() {}
        },
      });
      globals.ztoolkit = toolkit;
    });

    afterEach(async function () {
      try {
        stopOpenAlexHealthMonitoring();
        await scheduler.stopAutomaticCitationChecks();
        await cleanupRuntime();
      } finally {
        for (const id of timers.keys()) originalClear(id);
        Date.now = originalNow;
        globalThis.setTimeout = originalTimeout;
        globalThis.clearTimeout = originalClear;
        globals.addon = previousAddon;
        globals.ztoolkit = previousToolkit;
        restore?.();
        restore = undefined;
        library.restore();
      }
    });

    async function until(predicate: () => PollResult, message: string) {
      const deadline = originalNow() + 5000;
      while (predicate() !== true && originalNow() < deadline)
        await new Promise<void>((resolve) => originalTimeout(resolve, 20));
      const result = predicate();
      assert.isTrue(
        result,
        typeof result === "string"
          ? `${message} (tracker read: ${result})`
          : message,
      );
    }

    function fireNext(maximum: number) {
      const entry = [...timers.entries()].sort(
        (left, right) => left[1].at - right[1].at,
      )[0];
      assert.exists(entry, "eligible work needs a scheduled wake");
      const [id, timer] = entry!;
      assert.isAtMost(
        timer.at,
        maximum,
        "timer cannot postpone eligible work indefinitely",
      );
      clock = Math.max(clock, timer.at);
      originalClear(id);
      timers.delete(id);
      timer.callback();
    }
    async function targets() {
      const f = await fixture();
      f.files.time = clock;
      const runtime = await running(f);
      await runtime.write({
        papers: [
          { path: PAPER_A, coverage: supported(a.doi, "W9001", day(2)) },
          { path: PAPER_B, coverage: supported(b.doi, "W9002", day(2)) },
        ],
      });
      invalidateEffectiveMonitoringIndex();
      // An already overdue retry for the untouched paper competes with the
      // pause as well as its ordinary due time.
      library.prefs.set(
        pref("autoCheckRecoveryState"),
        serializeAutomaticCheckRecoveryState(
          recordAutomaticCheckFailure(
            { version: 1, pending: {} },
            idB,
            "server",
            clock - 3600000,
          ),
        ),
      );
      return { f, runtime };
    }

    for (const kind of ["rate-limit", "authentication"] as const) {
      for (const entry of [
        "due",
        "coverage",
        "paper-retry",
        "targeted",
        "forced",
        "queued",
        "restart",
        "credential-change",
        "manual",
      ] as const) {
        it(`${kind} pause governs ${entry}`, async function () {
          const { f, runtime } = await targets();
          const coverageAt = clock + 60000;
          if (entry === "coverage") {
            await runtime.write({
              papers: [
                {
                  path: PAPER_B,
                  coverage: {
                    source: "openalex",
                    identifier: b.doi,
                    status: "temporarily-unavailable",
                    reason: "openalex-not-found",
                    assessedAt: new Date(clock).toISOString(),
                    nextRecheckAt: new Date(coverageAt).toISOString(),
                  },
                },
              ],
            });
          } else if (entry === "paper-retry") {
            // Before its failure: one behind the last check is over (17.13).
            f.files.time = clock - 2 * 3600000;
            await runtime.recordCheck(check(f.files, PAPER_B, ["W1", "W2"]));
            f.files.time = clock;
          }
          const lastB = settledValue(runtime.projection.summary(PAPER_B))
            ?.lastCheck?.at;
          const requests: string[] = [];
          let fail = true;
          restore = await fakeCitingService(f, (seed) => {
            if (!["W9001", "W9002"].includes(seed)) return [];
            requests.push(seed);
            if (fail)
              throw new OpenAlexRequestError(
                kind,
                kind === "rate-limit" ? 429 : 401,
                5 * 60000,
              );
            return [citingWork("W1"), citingWork("W2")];
          });
          const httpCalls: string[] = [];
          const request = Zotero.HTTP.request;
          Zotero.HTTP.request = (async (
            ...args: Parameters<typeof request>
          ) => {
            if (!args[1].startsWith("https://api.openalex.org/works"))
              return request(...args);
            const url = decodeURIComponent(args[1]);
            const targetDoi = [a.doi, b.doi].find((doi) =>
              url.startsWith("https://api.openalex.org/works/doi:" + doi + "?"),
            );
            const targetSeed =
              /^https:\/\/api\.openalex\.org\/works\/(?:W9001|W9002)(?:\?|$)/.test(
                url,
              );
            const targetPage =
              /^https:\/\/api\.openalex\.org\/works\?.*\bfilter=cites:W900[12](?:[&,]|$)/.test(
                url,
              );
            if (targetDoi || targetSeed || targetPage) httpCalls.push(url);
            if (targetDoi === b.doi) {
              return {
                response: {
                  id: "https://openalex.org/W9002",
                  cited_by_count: 2,
                },
              } as XMLHttpRequest;
            }
            return request(...args);
          }) as typeof request;
          // A paper chosen anew loses its failure.
          if (entry !== "paper-retry")
            scheduler.scheduleAutomaticCheckForNewMonitor([library.items[1]]);
          const queued = Array.from(timers.values())[0]?.callback;
          if (entry === "manual") {
            let error: unknown;
            try {
              await fetchItemCitationCheck(library.items[0]);
            } catch (caught) {
              error = caught;
            }
            assert.exists(
              error,
              "real direct caller reports the check-wide failure",
            );
          } else {
            await scheduler.runAutomaticCitationCheck(false, [idA]);
          }
          assert.deepEqual(
            requests,
            ["W9001"],
            'requests must match ["W9001"]',
          );
          // The lower-level OpenAlex client also enforces a per-key cooldown,
          // using its own real clock. Clear that fixture state to test the
          // automatic gate independently; otherwise a bypass could be masked.
          clearOpenAlexRequestAdmission();
          if (entry === "manual") {
            fail = false;
            await fetchItemCitationCheck(library.items[0]);
            assert.deepEqual(
              requests,
              ["W9001", "W9001"],
              "manual Check Now bypasses the automatic gate for itself",
            );
            if (kind === "authentication") {
              // The answer shows that the key is good (17.14).
              assert.isUndefined(currentAutomaticCheckPause());
              fireNext(clock + 3000);
              f.files.time = clock;
              await until(
                () => requests.includes("W9002"),
                "the untouched paper is asked for after the answer",
              );
              return;
            }
          }
          const pausedCount = requests.length;
          const pausedHttpCount = httpCalls.length;
          if (entry === "coverage") {
            clock = coverageAt;
            f.files.time = clock;
          }
          fail = false;
          if (entry === "targeted") {
            scheduler.scheduleAutomaticCheckForNewMonitor([library.items[1]]);
            await scheduler.runAutomaticCitationCheck(false, [idB]);
          } else if (entry === "forced") {
            scheduler.scheduleAutomaticCheckAfterConfigurationChange();
            await scheduler.runAutomaticCitationCheck(true);
          } else if (entry === "queued") {
            assert.isFunction(queued, "queued must be callable");
            queued!();
            // Observe the callback before any stop could abort its pass.
            await new Promise<void>((resolve) => originalTimeout(resolve, 500));
          } else if (entry === "restart") {
            await scheduler.stopAutomaticCitationChecks();
            scheduler.startAutomaticCitationChecks();
            await scheduler.runAutomaticCitationCheck();
          } else {
            await scheduler.runAutomaticCitationCheck();
          }
          assert.lengthOf(
            requests,
            pausedCount,
            "no automatic request before the pause ends",
          );
          assert.lengthOf(
            httpCalls,
            pausedHttpCount,
            "no automatic HTTP request, including coverage lookup",
          );
          assert.equal(
            settledValue(runtime.projection.summary(PAPER_B))?.lastCheck?.at,
            lastB,
            "runtime.projection.summary(PAPER_B)?.lastCheck?.at must equal lastB",
          );
          assert.isAtMost(timers.size, 1, "one automatic scheduler timer");
          if (kind === "rate-limit")
            assert.equal(timers.size, 1, "paused work has a future wake");
          else
            assert.equal(
              timers.size,
              0,
              "credential pause without a retry stays idle",
            );
          for (const timer of timers.values()) {
            assert.isAbove(timer.at, clock, "no zero-delay wake loop");
            if (kind === "rate-limit")
              assert.equal(
                timer.at,
                pauseTime,
                "timer.at must equal pauseTime",
              );
          }

          // Credential changes release credential pauses, but not rate limits.
          if (entry === "credential-change" || kind === "authentication") {
            await setOpenAlexApiKey("new-test-key", {
              load: async () => "new-test-key",
              save: async () => undefined,
              remove: async () => undefined,
            });
            scheduler.scheduleAutomaticCheckAfterConfigurationChange();
            if (kind === "rate-limit") {
              await scheduler.runAutomaticCitationCheck(true);
              assert.lengthOf(
                requests,
                pausedCount,
                "Expected lengthOf for requests, pausedCount",
              );
              assert.lengthOf(
                httpCalls,
                pausedHttpCount,
                "Expected lengthOf for httpCalls, pausedHttpCount",
              );
            }
          }
          clearOpenAlexRequestAdmission();
          // Resume by firing the actual armed timer, rather than forcing a
          // new pass which could conceal a missing scheduler wake.
          const latest =
            kind === "authentication" ? clock + 15000 : pauseTime + 15000;
          if (!requests.slice(pausedCount).includes("W9002")) {
            fireNext(latest);
            f.files.time = clock;
          }
          await until(
            () => requests.slice(pausedCount).includes("W9002"),
            "eligible untouched work resumes from the scheduled wake",
          );
          await until(
            () =>
              checkSettled(
                runtime.projection.summary(PAPER_B),
                (summary) =>
                  Date.parse(summary?.lastCheck?.at ?? "") >
                  Date.parse(lastB ?? ""),
              ),
            "resumed work commits",
          );
          for (const timer of timers.values())
            assert.isAbove(
              timer.at,
              clock,
              "Expected isAbove for timer.at, clock",
            );
        });
      }
    }

    it("a restart of the checks begins without the wait for OpenAlex", async function () {
      const { f } = await targets();
      library.prefs.set(pref("autoCheckRecoveryState"), "");
      const requested: string[] = [];
      restore = await fakeCitingService(f, (seed) => {
        requested.push(seed);
        // A 503 would be repeated within the request, and this suite holds timers.
        throw new OpenAlexRequestError("network");
      });
      const dueAt = clock + 15000;
      scheduler.startAutomaticCitationChecks();
      assert.deepEqual(
        [...timers.values()].map(({ at }) => at),
        [dueAt],
      );
      await scheduler.runAutomaticCitationCheck(false, [idA]);
      assert.deepEqual(requested, ["W9001"], "only the targeted paper failed");
      assert.isUndefined(currentAutomaticCheckPause());
      const probeAt = clock + 3600000;
      scheduler.scheduleAutomaticHealthProbe(probeAt, () =>
        assert.fail("The future probe should stay armed"),
      );
      assert.deepEqual(
        [...timers.values()].map(({ at }) => at),
        [clock + 5 * 60000],
        "the untouched due paper waits as the failed one does",
      );
      const recovery = library.prefs.get(pref("autoCheckRecoveryState"));
      assert.isString(recovery);
      scheduler.restartAutomaticCitationChecks();
      await until(
        () => [...timers.values()].some(({ at }) => at === dueAt),
        "the checks have started again",
      );
      assert.deepEqual(
        [...timers.values()].map(({ at }) => at),
        [dueAt],
        "the untouched due paper is asked for soon",
      );
      assert.equal(library.prefs.get(pref("autoCheckRecoveryState")), recovery);
    });

    it("a designated credential retry is the first admitted automatic request", async function () {
      const { f } = await targets();
      const requests: string[] = [];
      restore = await fakeCitingService(f, (seed) => {
        requests.push(seed);
        return [citingWork("W1"), citingWork("W2")];
      });
      recordPause({ kind: "authentication", retryAt: pauseTime });
      scheduler.startAutomaticCitationChecks();
      await scheduler.runAutomaticCitationCheck(true, [idB]);
      assert.isEmpty(requests, "requests must be empty");
      assert.isNotEmpty(
        [...timers.values()],
        "[...timers.values()] must be nonempty",
      );
      assert.isTrue(
        [...timers.values()].every((timer) => timer.at === pauseTime),
        "[...timers.values()].every((timer) => timer.at === pauseTime) must be true",
      );
      clock = pauseTime - 1;
      await scheduler.runAutomaticCitationCheck(false, [idA]);
      assert.isEmpty(requests, "requests must be empty");
      fireNext(pauseTime + 15000);
      f.files.time = clock;
      await until(
        () => requests.includes("W9002"),
        "designated retry wakes eligible work",
      );
    });

    for (const kind of ["rate-limit", "authentication"] as const) {
      it(`real health probe is a single wake reason under ${kind}`, async function () {
        const f = await emptyFixture();
        await running(f);
        restore = await fakeCitingService(f, () => []);
        const requests: string[] = [];
        Zotero.HTTP.request = (async (_method, url) => {
          requests.push(url);
          return {
            response: {
              rate_limit: { credits_limit: 100, credits_remaining: 99 },
            },
          } as XMLHttpRequest;
        }) as typeof Zotero.HTTP.request;
        recordPause(
          kind === "rate-limit" ? { kind, until: pauseTime } : { kind },
        );
        scheduler.startAutomaticCitationChecks();
        startOpenAlexHealthMonitoring();
        assert.isEmpty(requests, "requests must be empty");
        if (kind === "rate-limit") {
          assert.deepEqual(
            [...timers.values()].map((timer) => timer.at),
            [pauseTime],
            "[...timers.values()].map((timer) => timer.at) must match [pauseTime]",
          );
        } else assert.equal(timers.size, 0, "timers.size must equal 0");
        clock += 30000;
        await setOpenAlexApiKey("changed-test-key", {
          load: async () => "changed-test-key",
          save: async () => undefined,
          remove: async () => undefined,
        });
        scheduler.scheduleAutomaticCheckAfterConfigurationChange();
        restartOpenAlexHealthMonitoring();
        if (kind === "rate-limit") {
          assert.isEmpty(
            requests,
            "credential change cannot end the rate-limit pause",
          );
          assert.deepEqual(
            [...timers.values()].map((timer) => timer.at),
            [pauseTime],
            "[...timers.values()].map((timer) => timer.at) must match [pauseTime]",
          );
          fireNext(pauseTime);
        } else if (!requests.length) fireNext(clock + 60000);
        await until(
          () => requests.length === 1,
          "health resumes after its release condition",
        );
        assert.include(
          requests[0],
          "/rate-limit",
          'requests[0] must include "/rate-limit"',
        );
        assert.isAtMost(timers.size, 1, "Expected isAtMost for timers.size, 1");
      });
    }

    async function driveHealthProbe({
      failure,
      order,
    }: {
      failure: boolean;
      order: "before" | "after";
    }) {
      await targets();
      const request = Zotero.HTTP.request;
      const credentialStore = {
        load: async () => null,
        save: async () => undefined,
        remove: async () => undefined,
      };
      const oldEntered = deferred();
      const newEntered = deferred();
      const oldRelease = deferred();
      const newRelease = deferred();
      const observations: unknown[] = [];
      let probes = 0;
      const reply = (remaining: number) =>
        ({
          response: {
            rate_limit: {
              credits_limit: 100,
              credits_remaining: remaining,
            },
          },
        }) as XMLHttpRequest;
      Zotero.HTTP.request = (async (...args: Parameters<typeof request>) => {
        if (!decodeURIComponent(args[1]).endsWith("/rate-limit"))
          throw new Error("Unexpected request during health probe");
        if (++probes === 1) {
          oldEntered.resolve();
          await oldRelease.promise;
          if (failure) throw new OpenAlexRequestError("authentication", 401);
          return reply(12);
        }
        newEntered.resolve();
        await newRelease.promise;
        return reply(97);
      }) as typeof request;
      const unsubscribe = subscribeOpenAlexHealth((state) =>
        observations.push(state),
      );
      const snapshot = () => ({
        health: currentOpenAlexHealth(),
        pause: currentAutomaticCheckPause(),
        wakes: [...timers].map(([id, { at }]) => [id, at]),
        observations: [...observations],
      });
      let previous: Promise<void> | undefined;
      let current: Promise<void> | undefined;
      let joined: Promise<void> | undefined;
      try {
        await setOpenAlexApiKey("old-health-test-key", credentialStore);
        startOpenAlexHealthMonitoring();
        previous = refreshOpenAlexHealth(true, true);
        await until(() => probes === 1, "old probe reached HTTP");
        await oldEntered.promise;
        await setOpenAlexApiKey("new-health-test-key", credentialStore);
        clearOpenAlexRequestAdmission();
        scheduler.startAutomaticCitationChecks();
        current = refreshOpenAlexHealth(true, true);
        // A joined HTTP probe cannot complete in reverse order. Still
        // release the old probe and verify what it publishes before
        // reporting that the reverse order was impossible.
        await new Promise<void>((resolve) => originalTimeout(resolve, 0));
        const concurrent = probes === 2;
        if (concurrent && order === "after") {
          await newEntered.promise;
          newRelease.resolve();
          await current;
        }
        const before = snapshot();
        oldRelease.resolve();
        await previous;
        assert.deepEqual(
          snapshot(),
          before,
          "the obsolete probe cannot publish health, pause or reschedule",
        );
        assert.isUndefined(
          currentAutomaticCheckPause(),
          "replacement credential remains unpaused",
        );
        assert.isTrue(
          concurrent,
          order === "after"
            ? "reverse order requires the replacement to leave while the old probe is held"
            : "the held replacement has its own HTTP request",
        );
        if (order === "before") {
          joined = refreshOpenAlexHealth(true, true);
          await new Promise<void>((resolve) => originalTimeout(resolve, 0));
          assert.equal(
            probes,
            2,
            "obsolete cleanup cannot clear the replacement's in-flight probe",
          );
        }
        newRelease.resolve();
        await Promise.all([current, joined]);
        assert.equal(currentOpenAlexHealth()?.outcome, "connected");
      } finally {
        oldRelease.resolve();
        newRelease.resolve();
        await Promise.allSettled([previous, current, joined]);
        unsubscribe();
        Zotero.HTTP.request = request;
      }
    }

    async function driveHealthWake({
      component,
      order,
    }: {
      component: string;
      order: "before" | "after";
    }) {
      const f = await fixture();
      await running(f);
      library.prefs.set(pref("checkMode"), "manual");
      const request = Zotero.HTTP.request;
      const store = {
        load: async () => null,
        save: async () => undefined,
        remove: async () => undefined,
      };
      let requests = 0;
      const release = deferred();
      Zotero.HTTP.request = (async () => {
        requests++;
        await release.promise;
        return {
          response: {
            rate_limit: { credits_limit: 100, credits_remaining: 90 },
          },
        } as XMLHttpRequest;
      }) as typeof request;
      try {
        await setOpenAlexApiKey("old-wake-test-key", store);
        scheduler.startAutomaticCitationChecks();
        startOpenAlexHealthMonitoring();
        assert.lengthOf(
          [...timers],
          1,
          "only the old credential health wake is armed",
        );
        const [oldId, obsolete] = [...timers][0];
        if (component === "credential")
          await setOpenAlexApiKey("new-wake-test-key", store);
        // Startup schedules a future probe. Advance time so the new
        // deadline cannot reuse the old timer, even with the same delay.
        clock += 1_000;
        startOpenAlexHealthMonitoring();
        assert.isFalse(timers.has(oldId), "the old timer was replaced");
        assert.lengthOf(
          [...timers],
          1,
          "only the current credential health wake is armed",
        );
        const [id, current] = [...timers][0];
        assert.isAbove(current.at, obsolete.at, "distinct future deadline");
        assert.equal(requests, 0, "neither probe has left before the callback");
        if (order === "after") {
          fireNext(current.at);
          await until(
            () => requests === 1,
            "the replacement wake admits its own probe",
          );
          release.resolve();
          await until(
            () =>
              currentOpenAlexHealth()?.outcome === "connected" &&
              timers.size === 1,
            "the replacement probe settles and arms its following health wake",
          );
        }
        const before = [...timers.entries()];
        clock = before[0][1].at;
        obsolete.callback();
        await new Promise<void>((resolve) => originalTimeout(resolve, 0));
        assert.deepEqual(
          {
            requests,
            wakes: [...timers.keys()],
            pause: currentAutomaticCheckPause(),
          },
          {
            requests: order === "after" ? 1 : 0,
            wakes: order === "after" ? before.map(([id]) => id) : [id],
            pause: undefined,
          },
          "obsolete callbacks cannot run current work or disturb its schedule",
        );
        if (order === "before") {
          fireNext(current.at);
          await until(
            () => requests === 1,
            "the current wake admits one probe",
          );
          release.resolve();
          await until(
            () => currentOpenAlexHealth()?.outcome === "connected",
            "the current wake settles and publishes health",
          );
        }
      } finally {
        release.resolve();
        await new Promise<void>((resolve) => originalTimeout(resolve, 0));
        await scheduler.stopAutomaticCitationChecks();
        Zotero.HTTP.request = request;
      }
    }

    const drivers = {
      healthProbe: driveHealthProbe,
      healthWake: driveHealthWake,
      citationRequest: async ({ failure, order }) => {
        await targets();
        library.prefs.set(pref("checkMode"), "manual");
        const store = {
          load: async () => null,
          save: async () => undefined,
          remove: async () => undefined,
        };
        const request = Zotero.HTTP.request;
        const entered = [deferred(), deferred()];
        const release = [deferred(), deferred()];
        const seen: string[] = [];
        const publications: unknown[] = [];
        await setOpenAlexApiKey("old-citation-test-key", store);
        startOpenAlexHealthMonitoring();
        const unsubscribe = subscribeOpenAlexHealth((state) =>
          publications.push(state),
        );
        Zotero.HTTP.request = (async (...args: Parameters<typeof request>) => {
          const seed = decodeURIComponent(args[1]).match(
            /filter=cites:(W\d+)/,
          )?.[1];
          const index = seed === "W9001" ? 0 : seed === "W9002" ? 1 : -1;
          if (index < 0)
            throw new Error("unexpected OpenAlex request " + args[1]);
          seen.push(seed!);
          const headers = args[2]?.headers as Record<string, string>;
          assert.equal(
            headers.Authorization,
            "Bearer " + (index ? "new" : "old") + "-citation-test-key",
          );
          entered[index].resolve();
          await release[index].promise;
          if (index === 0 && failure)
            throw new OpenAlexRequestError("authentication", 401);
          return {
            response: {
              results: [citingWork("W1"), citingWork("W2")],
              meta: { count: 2, next_cursor: null },
              rate_limit: {
                credits_limit: 100,
                credits_remaining: index ? 97 : 12,
              },
            },
          } as unknown as XMLHttpRequest;
        }) as typeof request;
        const launch = (index: number) =>
          refreshCitationFromView(
            library.items[index],
            () => {},
            createZoteroAbortController().signal,
          );
        const snapshot = () => ({
          health: currentOpenAlexHealth(),
          pause: currentAutomaticCheckPause(),
          wakes: [...timers].map(([id, { at }]) => [id, at]),
          publications: [...publications],
        });
        const old = launch(0).then(
          () => "success",
          (error: OpenAlexRequestError) => error.kind,
        );
        let replacement: ReturnType<typeof launch> | undefined;
        try {
          await until(
            () => seen.includes("W9001"),
            "original Check Now reached citation HTTP",
          );
          await entered[0].promise;
          await setOpenAlexApiKey("new-citation-test-key", store);
          scheduler.startAutomaticCitationChecks();
          replacement = launch(1);
          void replacement.catch(() => undefined);
          await until(
            () => seen.includes("W9002"),
            "replacement Check Now reached its own citation HTTP",
          );
          await entered[1].promise;
          if (order === "after") {
            release[1].resolve();
            await replacement;
            assert.equal(
              currentOpenAlexHealth()?.outcome,
              "connected",
              "the replacement published its health",
            );
          }
          const before = snapshot();
          release[0].resolve();
          assert.equal(
            await old,
            failure ? "authentication" : "success",
            "the old click still receives its own result",
          );
          assert.isUndefined(
            currentAutomaticCheckPause(),
            "an old Check Now 401 leaves the replacement credential unpaused",
          );
          assert.deepEqual(
            snapshot(),
            before,
            "obsolete citation HTTP cannot publish health, set a pause, or move a wake",
          );
          release[1].resolve();
          await replacement;
          assert.equal(
            currentOpenAlexHealth()?.outcome,
            "connected",
            "the replacement can publish normally",
          );
        } finally {
          for (const gate of release) gate.resolve();
          await Promise.allSettled([old, replacement]);
          unsubscribe();
          Zotero.HTTP.request = request;
        }
      },
    } satisfies PublicationDrivers<"wake">;
    for (const { title, run } of effectCases)
      it(title, function () {
        return run(drivers);
      });

    it("B-7 an automatic health authentication failure pauses every automatic entry until the credential changes", async function () {
      const { f, runtime } = await targets();
      const beforeB = settledValue(runtime.projection.summary(PAPER_B))
        ?.lastCheck?.at;
      restore = await fakeCitingService(f, () => [
        citingWork("W1"),
        citingWork("W2"),
      ]);
      const request = Zotero.HTTP.request;
      const requests: string[] = [];
      let rejectProbe = true;
      Zotero.HTTP.request = (async (...args: Parameters<typeof request>) => {
        const url = decodeURIComponent(args[1]);
        if (url.endsWith("/rate-limit")) {
          requests.push("health");
          if (rejectProbe)
            throw new OpenAlexRequestError("authentication", 401);
          return {
            response: {
              rate_limit: { credits_limit: 100, credits_remaining: 99 },
            },
          } as XMLHttpRequest;
        }
        requests.push(url.match(/filter=cites:(W\d+)/)?.[1] ?? url);
        return request(...args);
      }) as typeof request;
      scheduler.startAutomaticCitationChecks();
      startOpenAlexHealthMonitoring();
      restartOpenAlexHealthMonitoring();
      // Join the scheduler's in-flight probe as an automatic request so this
      // checkpoint includes its failure handling and never invokes a manual check.
      await refreshOpenAlexHealth(true, true);
      assert.deepEqual(
        requests,
        ["health"],
        "the first request was the health probe",
      );
      const unhealthy = currentOpenAlexHealth();
      assert.equal(unhealthy?.outcome, "failed");
      if (unhealthy?.outcome === "failed")
        assert.equal(unhealthy.errorKind, "authentication");
      const pause = currentAutomaticCheckPause();
      rejectProbe = false;
      clock += 60000;
      f.files.time = clock;
      clearOpenAlexRequestAdmission();
      await scheduler.runAutomaticCitationCheck(false, [idB]);
      await scheduler.runAutomaticCitationCheck(true);
      restartOpenAlexHealthMonitoring();
      await refreshOpenAlexHealth(true, true);
      assert.deepEqual(
        { pause, requests },
        { pause: { kind: "authentication" }, requests: ["health"] },
        "the probe's authentication failure sets the shared pause and blocks every subsequent automatic request",
      );

      await setOpenAlexApiKey("recovered-test-key", {
        load: async () => "recovered-test-key",
        save: async () => undefined,
        remove: async () => undefined,
      });
      assert.isUndefined(
        currentAutomaticCheckPause(),
        "the credential change releases the pause",
      );
      scheduler.scheduleAutomaticCheckAfterConfigurationChange();
      clearOpenAlexRequestAdmission();
      restartOpenAlexHealthMonitoring();
      await refreshOpenAlexHealth(true, true);
      assert.deepEqual(
        requests,
        ["health", "health"],
        "health resumes after release",
      );
      fireNext(clock + 15000);
      f.files.time = clock;
      await until(
        () => requests.includes("W9002"),
        "eligible citation work resumes after release",
      );
      await until(
        () =>
          checkSettled(
            runtime.projection.summary(PAPER_B),
            (summary) =>
              Date.parse(summary?.lastCheck?.at ?? "") >
              Date.parse(beforeB ?? ""),
          ),
        "resumed citation work commits",
      );
    });

    it("the real health deadline later than a rate-limit release remains the single wake", async function () {
      const f = await emptyFixture();
      await running(f);
      restore = await fakeCitingService(f, () => []);
      const probeAt = pauseTime + 60000;
      saveOpenAlexFailedState(
        "test-only",
        new OpenAlexRequestError("server", 503),
        new Date(now).toISOString(),
        undefined,
        { attemptCount: 1, nextCheckAt: new Date(probeAt).toISOString() },
      );
      const requests: string[] = [];
      Zotero.HTTP.request = (async (_method, url) => {
        requests.push(url);
        return {
          response: {
            rate_limit: { credits_limit: 100, credits_remaining: 99 },
          },
        } as XMLHttpRequest;
      }) as typeof Zotero.HTTP.request;
      recordPause({ kind: "rate-limit", until: pauseTime });
      scheduler.startAutomaticCitationChecks();
      startOpenAlexHealthMonitoring();
      assert.deepEqual(
        [...timers.values()].map((timer) => timer.at),
        [probeAt],
        "[...timers.values()].map((timer) => timer.at) must match [probeAt]",
      );
      clock = pauseTime;
      await scheduler.runAutomaticCitationCheck();
      assert.isEmpty(requests, "requests must be empty");
      fireNext(probeAt);
      await until(
        () => requests.length === 1,
        "health resumes at its own later deadline",
      );
      assert.include(
        requests[0],
        "/rate-limit",
        'requests[0] must include "/rate-limit"',
      );
    });

    it("A-5 a manual rate limit during automatic health backoff stops the 503 retry", async function () {
      const { f } = await targets();
      const healthURL = "https://api.openalex.org/rate-limit";
      const manualSeeds: string[] = [];
      restore = await fakeCitingService(f, (seed) => {
        manualSeeds.push(seed);
        throw new OpenAlexRequestError("rate-limit", 429, pauseTime - clock);
      });
      const request = Zotero.HTTP.request;
      let healthRequests = 0;
      Zotero.HTTP.request = (async (...args: Parameters<typeof request>) => {
        if (args[1] !== healthURL) return request(...args);
        if (++healthRequests === 1)
          throw new OpenAlexRequestError("server", 503);
        return {
          response: {
            rate_limit: { credits_limit: 100, credits_remaining: 99 },
          },
        } as XMLHttpRequest;
      }) as typeof request;
      startOpenAlexHealthMonitoring();
      restartOpenAlexHealthMonitoring();
      await until(
        () =>
          healthRequests === 1 &&
          [...timers.values()].some(({ at }) => at === now + 1000),
        "the automatic health probe has entered its first 503 backoff",
      );
      const retry = [...timers.entries()].find(
        ([, timer]) => timer.at === now + 1000,
      )!;
      const fireRetryIfWaiting = () => {
        const [id, timer] = retry;
        if (!timers.delete(id)) return;
        originalClear(id);
        timer.callback();
      };
      try {
        const [manual] = await Promise.allSettled([
          fetchItemCitationCheck(library.items[0]),
        ]);
        assert.equal(
          manual.status,
          "rejected",
          "the manual citation check hit its rate limit",
        );
        assert.deepEqual(
          manualSeeds,
          ["W9001"],
          "the only citation request was the direct check of A",
        );
        assert.deepEqual(
          currentAutomaticCheckPause(),
          { kind: "rate-limit", until: pauseTime },
          "the direct check established the shared pause during backoff",
        );
        clock = now + 1000;
        fireRetryIfWaiting();
        await new Promise<void>((resolve) => originalTimeout(resolve, 0));
        assert.equal(
          healthRequests,
          1,
          "the automatic health retry cannot leave under the new pause",
        );
      } finally {
        fireRetryIfWaiting();
        await new Promise<void>((resolve) => originalTimeout(resolve, 0));
      }
    });

    for (const command of [
      "Center Check All",
      "preferences connection check",
    ] as const) {
      it(`A-5 ${command} establishes the shared pause on authentication failure`, async function () {
        const { f } = await targets();
        const failure = new OpenAlexRequestError("authentication", 401);
        let failCheckAll = command === "Center Check All";
        const citationSeeds: string[] = [];
        restore = await fakeCitingService(f, (seed) => {
          citationSeeds.push(seed);
          if (failCheckAll) throw failure;
          return [citingWork("W1"), citingWork("W2")];
        });
        let connectionRequests = 0;
        const request = Zotero.HTTP.request;
        Zotero.HTTP.request = (async (...args: Parameters<typeof request>) => {
          if (args[1] !== "https://api.openalex.org/rate-limit")
            return request(...args);
          connectionRequests++;
          throw failure;
        }) as typeof request;
        let prefsWindow: Window | undefined;
        try {
          if (command === "Center Check All") {
            const win = await openCenter(library.items[0], showCitationCenter);
            const button = () =>
              win.document.querySelector<HTMLButtonElement>(
                "#citation-center-refresh-all",
              );
            await until(
              () => Boolean(button() && !button()?.disabled),
              "Center Check All can be started",
            );
            button()!.click();
            await until(
              () =>
                citationSeeds.length > 0 &&
                !button()?.disabled &&
                button()?.getAttribute("aria-label") ===
                  getString("citation-center-refresh-all"),
              "the actual Check All completed after its authentication failure",
            );
          } else {
            startOpenAlexHealthMonitoring();
            const url = `chrome://${config.addonRef}/content/citationCenter.xhtml`;
            prefsWindow = Zotero.getMainWindow().openDialog(
              url,
              "",
              "chrome,dialog=no,width=400,height=200",
            ) as Window;
            await until(
              () =>
                prefsWindow?.document.documentURI === url &&
                prefsWindow.document.readyState === "complete",
              "preferences command fixture loads",
            );
            const doc = prefsWindow.document;
            const input = doc.createElementNS(
              "http://www.w3.org/1999/xhtml",
              "input",
            ) as HTMLInputElement;
            input.id = "citationtracker-api-key";
            const button = doc.createElementNS(
              "http://www.w3.org/1999/xhtml",
              "button",
            ) as HTMLButtonElement;
            button.id = "citationtracker-check-openalex-connection";
            doc.getElementById("citation-center-host")!.append(input, button);
            registerPrefsScripts(prefsWindow);
            input.value = "test-only";
            const event = doc.createEvent("Event");
            event.initEvent("command", true, true);
            button.dispatchEvent(event);
            await until(
              () =>
                connectionRequests === 1 &&
                !button.disabled &&
                currentOpenAlexHealth()?.outcome === "failed",
              "the real connection command completed and reported its failed health state",
            );
          }
          failCheckAll = false;
          clearOpenAlexRequestAdmission();
          const before = citationSeeds.length;
          await scheduler.runAutomaticCitationCheck(true, [idB]);
          assert.deepEqual(
            {
              pause: currentAutomaticCheckPause()?.kind,
              subsequentAutomaticRequests: citationSeeds.slice(before),
            },
            { pause: "authentication", subsequentAutomaticRequests: [] },
            `${command} sets the same pause that refuses automatic requests`,
          );
        } finally {
          prefsWindow?.close();
          disposeCitationCenter();
        }
      });
    }

    for (const [kind, status] of [
      ["authentication", 401],
      ["rate-limit", 429],
      ["network", undefined],
    ] as const) {
      it(`W-6 manual availability lookup ${kind === "network" ? "guard leaves checks unpaused" : "shares a " + kind + " pause"}`, async function () {
        await running(await emptyFixture());
        library.prefs.set(pref("checkMode"), "manual");
        const credentials = {
          load: async () => null,
          save: async () => undefined,
          remove: async () => undefined,
        };
        await setOpenAlexApiKey("fixture-availability", credentials);
        clearOpenAlexRequestAdmission();
        const request = Zotero.HTTP.request;
        const error = new OpenAlexRequestError(
          kind,
          status,
          kind === "rate-limit" ? 60_000 : undefined,
        );
        const requests: string[] = [];
        const menu = await registerFixtureItemMenu();
        const alerts = observeCommandAlerts();
        Zotero.HTTP.request = (async (_method, url) => {
          requests.push(decodeURIComponent(url));
          throw error;
        }) as typeof request;
        try {
          menu.select(library.items[0]);
          const command = menu.paperAction("check");
          assert.isTrue(command.visible && command.enabled);
          command.command();
          await until(
            () =>
              alerts.messages.some((message) =>
                message.includes(openAlexErrorMessage(error)),
              ),
            "native menu reports the lookup failure",
          );
          assert.lengthOf(requests, 1);
          assert.include(requests[0], "/works/doi:" + a.doi);
          assert.equal(
            currentAutomaticCheckPause()?.kind,
            kind === "network" ? undefined : kind,
          );
        } finally {
          alerts.dispose();
          menu.dispose();
          Zotero.HTTP.request = request;
          clearOpenAlexCredentialCache();
          clearOpenAlexRequestAdmission();
        }
      });
    }

    for (const outcome of ["replacement page", "obsolete request"] as const) {
      it(`W-6 ${outcome === "obsolete request" ? "guard ignores an obsolete request's 401" : "a 401 on the replacement credential's page pauses automatic checks"}`, async function () {
        await targets();
        library.prefs.set(pref("checkMode"), "manual");
        const credentials = {
          load: async () => null,
          save: async () => undefined,
          remove: async () => undefined,
        };
        await setOpenAlexApiKey("fixture-A", credentials);
        clearOpenAlexRequestAdmission();
        const request = Zotero.HTTP.request;
        const entered = deferred();
        const release = deferred();
        const used: string[] = [];
        const error = new OpenAlexRequestError("authentication", 401);
        Zotero.HTTP.request = (async (_method, url, options) => {
          assert.include(decodeURIComponent(url), "filter=cites:W9001");
          used.push((options?.headers as Record<string, string>).Authorization);
          if (used.length === 1) {
            entered.resolve();
            await release.promise;
            if (outcome === "replacement page")
              return {
                response: {
                  results: [citingWork("W1")],
                  meta: { count: 2, next_cursor: "page-two" },
                },
              } as XMLHttpRequest;
          }
          throw error;
        }) as typeof request;
        const checking = fetchItemCitationCheck(library.items[0]).catch(
          (error: unknown) => error,
        );
        try {
          await Promise.race([
            entered.promise,
            checking.then(() =>
              assert.fail(
                "the check finished before its first page was requested",
              ),
            ),
          ]);
          await setOpenAlexApiKey("fixture-B", credentials);
          release.resolve();
          assert.strictEqual(await checking, error);
          assert.deepEqual(
            used,
            outcome === "replacement page"
              ? ["Bearer fixture-A", "Bearer fixture-B"]
              : ["Bearer fixture-A"],
          );
          assert.equal(
            currentAutomaticCheckPause()?.kind,
            outcome === "replacement page" ? "authentication" : undefined,
          );
        } finally {
          release.resolve();
          await checking;
          Zotero.HTTP.request = request;
          clearOpenAlexCredentialCache();
          clearOpenAlexRequestAdmission();
        }
      });
    }

    it("competing credential retry cannot wake during a rate-limit pause", async function () {
      const { f } = await targets();
      const requests: string[] = [];
      restore = await fakeCitingService(f, (seed) => {
        requests.push(seed);
        return [citingWork("W1")];
      });
      recordPause({ kind: "authentication", retryAt: now + 60000 });
      recordPause({ kind: "rate-limit", until: pauseTime });
      scheduler.startAutomaticCitationChecks();
      assert.deepEqual(
        [...timers.values()].map((timer) => timer.at),
        [pauseTime],
        "[...timers.values()].map((timer) => timer.at) must match [pauseTime]",
      );
      clock = now + 60000;
      await scheduler.runAutomaticCitationCheck(true, [idB]);
      assert.isEmpty(requests, "requests must be empty");
      fireNext(pauseTime);
      await until(
        () => requests.includes("W9002"),
        "competing retry resumes after rate limit",
      );
    });

    async function openCheckNow(withInterval = false) {
      const url = `chrome://${config.addonRef}/content/citationCenter.xhtml`;
      const win = Zotero.getMainWindow().openDialog(
        url,
        "",
        "chrome,dialog=no,width=400,height=200",
      ) as Window;
      await until(
        () =>
          win.document.documentURI === url &&
          win.document.readyState === "complete",
        "the preference command window loads",
      );
      const button = win.document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "button",
      ) as HTMLButtonElement;
      button.id = "citationtracker-run-now";
      win.document.getElementById("citation-center-host")!.append(button);
      const interval = win.document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "input",
      ) as HTMLInputElement;
      if (withInterval) {
        interval.id = "citationtracker-check-interval";
        win.document.getElementById("citation-center-host")!.append(interval);
      }
      registerPrefsScripts(win);
      return {
        win,
        button,
        click: () => button.dispatchEvent(new win.Event("command")),
        changeInterval: () => {
          interval.value = "48";
          interval.dispatchEvent(new win.Event("command"));
        },
      };
    }

    for (const outcome of ["401", "429", "quota", "no key"] as const) {
      it(`case 11 browsing ${outcome} pauses automatic requests without the health observer`, async function () {
        await targets();
        const credentials = {
          load: async () => null,
          save: async () => {},
          remove: async () => {},
        };
        await setOpenAlexApiKey(
          outcome === "no key" ? "" : "browsing-fixture",
          credentials,
        );
        clearOpenAlexRequestAdmission();
        const browse = () =>
          requestOpenAlexRelationshipData({
            kind: "work",
            target: { kind: "id", value: "W9001" },
            profile: "metadata",
          });
        const request = Zotero.HTTP.request;
        const seen: string[] = [];
        const kind =
          outcome === "401" || outcome === "no key"
            ? "authentication"
            : "rate-limit";
        Zotero.HTTP.request = (async (_method, url) => {
          seen.push(decodeURIComponent(url));
          if (url.includes("/works/W9001") && outcome === "quota")
            return {
              response: {
                id: "W9001",
                rate_limit: { credits_remaining: 0, resets_in_seconds: 120 },
              },
            } as XMLHttpRequest;
          if (url.includes("/works/W9001"))
            throw new OpenAlexRequestError(
              kind,
              outcome === "401" ? 401 : 429,
              120000,
            );
          return {
            response: {
              meta: { count: 1, next_cursor: null },
              results: [citingWork("W1")],
            },
          } as XMLHttpRequest;
        }) as typeof request;
        try {
          if (outcome === "quota") {
            await browse();
            // Start the refusal with the request's quota known and a clear
            // scheduler pause, even if observing quota already set one.
            library.prefs.delete(pref("autoCheckPause"));
          }
          assert.isUndefined(
            currentAutomaticCheckPause(),
            "the refusal starts without a shared pause",
          );
          const error = await browse().catch((error: unknown) => error);
          assert.propertyVal(error as object, "kind", kind);
          assert.lengthOf(
            seen,
            outcome === "no key" ? 0 : 1,
            "refusals do not issue another HTTP request",
          );
          const calls = seen.slice();
          const pause = currentAutomaticCheckPause()?.kind;
          // For a quota failure, remove the HTTP layer's own deadline so only
          // the shared automatic admission decision can block the due pass.
          if (outcome !== "no key") clearOpenAlexRequestAdmission();
          await scheduler.runAutomaticCitationCheck(true, [idB]);
          assert.deepEqual(
            { pause, seen },
            { pause: kind, seen: calls },
            "browsing established the shared pause before automatic admission",
          );
        } finally {
          Zotero.HTTP.request = request;
          clearOpenAlexCredentialCache();
          clearOpenAlexRequestAdmission();
        }
      });
    }

    for (const entry of ["scheduled pass", "direct Check Now"] as const) {
      it(`case 11 ${entry} retries the same paper after an obsolete 401 without recording it`, async function () {
        const { f, runtime } = await targets();
        library.prefs.set(
          pref("checkMode"),
          entry === "scheduled pass" ? "automatic" : "manual",
        );
        await runtime.write({ papers: [{ path: PAPER_B, monitored: false }] });
        if (entry !== "scheduled pass")
          await runtime.recordCheck(
            check(f.files, PAPER_A, ["W1", "W2"], {
              at: new Date(clock - 60000).toISOString(),
            }),
          );
        const credentials = {
          load: async () => null,
          save: async () => {},
          remove: async () => {},
        };
        await setOpenAlexApiKey("obsolete-fixture", credentials);
        clearOpenAlexRequestAdmission();
        const request = Zotero.HTTP.request;
        const release = deferred();
        const seen: string[] = [];
        const recovery = () =>
          library.prefs.get(pref("autoCheckRecoveryState"));
        const scheduleState = () => ({
          pause: currentAutomaticCheckPause(),
          recovery: recovery(),
          wakes: [...timers.values()].map(({ at }) => at).sort(),
        });
        const state = async () => {
          let observed:
            | (ReturnType<typeof scheduleState> & {
                lastCheck: PaperSummary["lastCheck"] | undefined;
              })
            | undefined;
          // A publication can briefly withdraw the summary. Capture only a
          // settled read, including an actual absent summary if it is known.
          await until(
            () =>
              checkSettled(runtime.projection.summary(PAPER_A), (summary) => {
                observed = {
                  ...scheduleState(),
                  lastCheck: summary?.lastCheck,
                };
                return true;
              }),
            "the summary is current at the credential checkpoint",
          );
          return observed!;
        };
        let atRetry: Awaited<ReturnType<typeof state>> | undefined;
        const failure = new OpenAlexRequestError("authentication", 401);
        Zotero.HTTP.request = (async (_method, url, options) => {
          assert.include(decodeURIComponent(url), "filter=cites:W9001");
          seen.push((options?.headers as Record<string, string>).Authorization);
          if (seen.length === 1) {
            await release.promise;
            throw failure;
          }
          atRetry = await state();
          return {
            response: {
              meta: { count: 2, next_cursor: null },
              results: [citingWork("W1"), citingWork("W2")],
            },
          } as XMLHttpRequest;
        }) as typeof request;
        let direct: Awaited<ReturnType<typeof openCheckNow>> | undefined;
        const alerts = observeCommandAlerts();
        try {
          if (entry === "scheduled pass") {
            scheduler.startAutomaticCitationChecks();
            fireNext(clock + 15000);
          } else {
            direct = await openCheckNow();
            direct.click();
          }
          await until(
            () => seen.length === 1,
            "this admitted run starts the paper with the old credential",
          );
          await setOpenAlexApiKey("replacement-fixture", credentials);
          const expected = await state();
          release.resolve();
          await until(
            () =>
              atRetry !== undefined ||
              currentAutomaticCheckPause() !== undefined ||
              recovery() !== expected.recovery ||
              alerts.messages.length > 0,
            "the same admitted run retries the paper without waiting for a future wake",
          );
          assert.deepEqual(
            seen,
            ["Bearer obsolete-fixture", "Bearer replacement-fixture"],
            "the same admitted run checks A with the current credential",
          );
          assert.deepEqual(
            atRetry,
            expected,
            "the obsolete failure leaves pause, recovery, schedule and history alone",
          );
          await until(
            () =>
              checkSettled(
                runtime.projection.summary(PAPER_A),
                (summary) =>
                  JSON.stringify(summary?.lastCheck) !==
                  JSON.stringify(expected.lastCheck),
              ),
            "the replacement result is recorded",
          );
          if (direct) {
            await until(
              () => !direct!.button.disabled,
              "the original Check Now finishes",
            );
            assert.isEmpty(
              alerts.messages,
              "the superseded failure was never reported as this click's outcome",
            );
          }
        } finally {
          release.resolve();
          await scheduler.stopAutomaticCitationChecks();
          alerts.dispose();
          direct?.win.close();
          Zotero.HTTP.request = request;
          clearOpenAlexCredentialCache();
          clearOpenAlexRequestAdmission();
        }
      });
    }

    it("S3 a settings restart preserves both waiting Check Now callers", async function () {
      const { f } = await targets();
      restore = await fakeCitingService(f, () => {
        throw new OpenAlexRequestError("authentication", 401);
      });
      const failure = new OpenAlexRequestError("authentication", 401);
      const lock = holdCoordinatorTurn(library.items[0]);
      const prefs = await openCheckNow(true);
      const alerts = observeCommandAlerts();
      const active = scheduler.runAutomaticCitationCheck(true, [idA]);
      const reports = () =>
        alerts.messages.filter((text) =>
          text.includes(openAlexErrorMessage(failure)),
        );
      try {
        await Promise.race([
          lock.queued,
          active.then(() =>
            assert.fail("the pass waits inside A's coordinator"),
          ),
        ]);
        prefs.click();
        await until(
          () => !prefs.button.disabled,
          "the first Check Now is queued",
        );
        prefs.changeInterval();
        assert.equal(
          library.prefs.get(pref("autoCheckIntervalHours")),
          48,
          "the settings command restarts the scheduler",
        );
        prefs.click();
        await until(
          () => !prefs.button.disabled,
          "the second Check Now is queued before shutdown settles",
        );
        assert.isEmpty(reports());
        await lock.unlock();
        await active;
        await until(
          () => reports().length === 2,
          "both Check Now callers receive the outcome across the settings restart",
        );
        assert.lengthOf(reports(), 2);
      } finally {
        await lock.dispose();
        await Promise.allSettled([active]);
        await scheduler.stopAutomaticCitationChecks();
        alerts.dispose();
        prefs.win.close();
      }
    });

    for (const entry of ["pass", "single refresh"] as const) {
      it(`S4 ${entry} preserves an earlier paper diagnostic after an obsolete 401`, async function () {
        await targets();
        const credentials = {
          load: async () => null,
          save: async () => {},
          remove: async () => {},
        };
        await setOpenAlexApiKey("obsolete-fixture", credentials);
        clearOpenAlexRequestAdmission();
        const item = library.items[0];
        recordCitationCheckError(
          { libraryID: item.libraryID, key: item.key },
          new OpenAlexRequestError("server", 503),
        );
        const diagnostic = () =>
          library.prefs.get(pref("citationCheckDiagnostics"));
        const prior = diagnostic();
        assert.isString(prior);
        const failure = new OpenAlexRequestError("authentication", 401);
        const request = Zotero.HTTP.request;
        const entered = deferred();
        const release = deferred();
        const used: string[] = [];
        let atRetry: unknown;
        Zotero.HTTP.request = (async (_method, url, options) => {
          assert.include(decodeURIComponent(url), "filter=cites:W9001");
          used.push((options?.headers as Record<string, string>).Authorization);
          if (used.length === 1) {
            entered.resolve();
            await release.promise;
            throw failure;
          }
          atRetry = diagnostic();
          return {
            response: {
              meta: { count: 1, next_cursor: null },
              results: [citingWork("W1")],
            },
          } as XMLHttpRequest;
        }) as typeof request;
        let pass: Promise<unknown> | undefined;
        try {
          let win: Window | undefined;
          const refresh = () =>
            win?.document.querySelector<HTMLButtonElement>(
              "[data-center-refresh]",
            );
          if (entry === "pass")
            pass = scheduler.runAutomaticCitationCheck(true, [idA]);
          else {
            win = await openCenter(item, showCitationCenter);
            await until(
              () => refresh()?.disabled === false,
              "the Center offers a single refresh",
            );
            refresh()!.click();
          }
          await entered.promise;
          await setOpenAlexApiKey("replacement-fixture", credentials);
          release.resolve();
          if (pass) {
            await pass;
            assert.deepEqual(used, [
              "Bearer obsolete-fixture",
              "Bearer replacement-fixture",
            ]);
            assert.deepEqual(
              atRetry,
              prior,
              "the old failure stays stored before the replacement request",
            );
          } else {
            await until(
              () =>
                refresh()?.disabled === false &&
                // The click comes before the list is there, which must not
                // replace the message.
                Boolean(
                  win?.document.querySelector(
                    "#citation-center-detail .cc-card",
                  ),
                ) &&
                Boolean(
                  win?.document
                    .querySelector('[data-feedback-scope="detail"]')
                    ?.textContent?.includes(openAlexErrorMessage(failure)),
                ),
              "the single refresh reports its own obsolete failure",
            );
            assert.deepEqual(used, ["Bearer obsolete-fixture"]);
            assert.deepEqual(
              diagnostic(),
              prior,
              "the single refresh leaves the earlier stored failure intact",
            );
          }
        } finally {
          release.resolve();
          await Promise.allSettled([pass]);
          disposeCitationCenter();
          Zotero.HTTP.request = request;
          clearOpenAlexCredentialCache();
          clearOpenAlexRequestAdmission();
        }
      });
    }

    for (const entry of [
      "scheduled pass",
      "Check Now",
      "availability recheck",
    ] as const) {
      it(`S4 ${entry} keeps coverage unchanged after an obsolete DOI lookup 404`, async function () {
        const runtime = await running(await emptyFixture());
        await runtime.write({ papers: [{ path: PAPER_A, monitored: true }] });
        library.prefs.set(
          pref("checkMode"),
          entry === "scheduled pass" ? "automatic" : "manual",
        );
        const credentials = {
          load: async () => null,
          save: async () => {},
          remove: async () => {},
        };
        await setOpenAlexApiKey("obsolete-fixture", credentials);
        clearOpenAlexRequestAdmission();
        const request = Zotero.HTTP.request;
        const release = deferred();
        const lookups: string[] = [];
        const citing: string[] = [];
        const coverage = () => runtime.projection.summary(PAPER_A);
        let before: PaperSummary["coverage"] | undefined;
        await until(
          () =>
            checkSettled(coverage(), (summary) => {
              before = summary?.coverage;
              return true;
            }),
          "the initial coverage is readable",
        );
        const unavailablePublications: PaperSummary["coverage"][] = [];
        const unsubscribe = runtime.projection.subscribe(() => {
          const read = coverage();
          if (
            read.kind === "value" &&
            read.value?.coverage?.status === "temporarily-unavailable"
          )
            unavailablePublications.push(read.value.coverage);
        });
        let atRetry: PaperSummary["coverage"] | undefined;
        const failure = new OpenAlexRequestError("not-found", 404);
        Zotero.HTTP.request = (async (_method, url, options) => {
          const credential = (options?.headers as Record<string, string>)
            .Authorization;
          if (decodeURIComponent(url).includes("/works/doi:")) {
            lookups.push(credential);
            if (lookups.length === 1) {
              await release.promise;
              throw failure;
            }
            await until(
              () =>
                checkSettled(coverage(), (summary) => {
                  atRetry = summary?.coverage;
                  return true;
                }),
              "coverage at the replacement DOI lookup is readable",
            );
            return {
              response: { id: "https://openalex.org/W9001", cited_by_count: 1 },
            } as XMLHttpRequest;
          }
          assert.include(decodeURIComponent(url), "filter=cites:W9001");
          citing.push(credential);
          return {
            response: {
              meta: { count: 1, next_cursor: null },
              results: [citingWork("W1")],
            },
          } as XMLHttpRequest;
        }) as typeof request;
        const alerts = observeCommandAlerts();
        let direct: Awaited<ReturnType<typeof openCheckNow>> | undefined;
        let menu:
          Awaited<ReturnType<typeof registerFixtureItemMenu>> | undefined;
        try {
          if (entry === "scheduled pass") {
            scheduler.startAutomaticCitationChecks();
            fireNext(clock + 15000);
          } else if (entry === "Check Now") {
            direct = await openCheckNow();
            direct.click();
          } else {
            menu = await registerFixtureItemMenu();
            menu.select(library.items[0]);
            const check = menu.paperAction("check");
            assert.isTrue(check.visible && check.enabled);
            check.command();
          }
          await until(
            () => lookups.length === 1,
            "the initial DOI lookup uses the old credential",
          );
          await setOpenAlexApiKey("replacement-fixture", credentials);
          release.resolve();
          await until(
            () =>
              lookups.length > 1 ||
              alerts.messages.length > 0 ||
              checkSettled(
                coverage(),
                (summary) =>
                  summary?.coverage?.status === "temporarily-unavailable",
              ) === true,
            "the obsolete DOI outcome is handled by the original request",
          );
          if (entry === "availability recheck") {
            await until(
              () => checkSettled(coverage(), () => true),
              "the coverage after the recheck is readable",
            );
            assert.deepEqual(
              settledValue(coverage())?.coverage,
              before,
              "an obsolete availability 404 cannot record unavailable coverage",
            );
            assert.deepEqual(lookups, ["Bearer obsolete-fixture"]);
            assert.isEmpty(citing);
            assert.isTrue(
              alerts.messages.some((text) =>
                text.includes(openAlexErrorMessage(failure)),
              ),
              "the availability command reports its own failed lookup",
            );
          } else {
            assert.deepEqual(
              lookups,
              ["Bearer obsolete-fixture", "Bearer replacement-fixture"],
              "the same run repeats the obsolete DOI lookup with the replacement credential",
            );
            await until(
              () => citing.length > 0,
              "the replacement lookup starts the citation check",
            );
            assert.deepEqual(
              atRetry,
              before,
              "the obsolete DOI 404 leaves coverage unchanged before the replacement lookup",
            );
            assert.deepEqual(citing, ["Bearer replacement-fixture"]);
            await until(
              () =>
                checkSettled(
                  coverage(),
                  (summary) =>
                    summary?.coverage?.status === "supported" &&
                    Boolean(summary.lastCheck),
                ),
              "the replacement check commits coverage and history",
            );
          }
          assert.isEmpty(
            unavailablePublications,
            "no unavailable coverage was ever published for the obsolete DOI lookup",
          );
        } finally {
          release.resolve();
          await scheduler.stopAutomaticCitationChecks();
          unsubscribe();
          alerts.dispose();
          direct?.win.close();
          menu?.dispose();
          Zotero.HTTP.request = request;
          clearOpenAlexCredentialCache();
          clearOpenAlexRequestAdmission();
        }
      });
    }

    for (const entry of ["scheduled pass", "Check Now"] as const) {
      it(`S4 ${entry} retains the cached identity after an obsolete citing-list 404`, async function () {
        const { f, runtime } = await targets();
        await runtime.write({ papers: [{ path: PAPER_B, monitored: false }] });
        library.prefs.set(
          pref("checkMode"),
          entry === "scheduled pass" ? "automatic" : "manual",
        );
        if (entry === "Check Now")
          await runtime.recordCheck(
            check(f.files, PAPER_A, ["W1", "W2"], {
              at: new Date(clock - 60000).toISOString(),
            }),
          );
        const credentials = {
          load: async () => null,
          save: async () => {},
          remove: async () => {},
        };
        await setOpenAlexApiKey("obsolete-fixture", credentials);
        clearOpenAlexRequestAdmission();
        const state = () => runtime.projection.summary(PAPER_A);
        let before: PaperSummary | undefined;
        await until(
          () =>
            checkSettled(state(), (summary) => {
              before = summary;
              return true;
            }),
          "the cached identity is readable",
        );
        assert.deepInclude(before!.coverage!, {
          status: "supported",
          seedOpenAlexId: "W9001",
        });
        const request = Zotero.HTTP.request;
        const release = deferred();
        const requests: { work: string; credential: string }[] = [];
        const coveragePublications: PaperSummary["coverage"][] = [];
        const unsubscribe = runtime.projection.subscribe(() => {
          const read = state();
          if (read.kind === "value")
            coveragePublications.push(read.value?.coverage ?? null);
        });
        let atRetry: PaperSummary["coverage"] | undefined;
        Zotero.HTTP.request = (async (_method, url, options) => {
          const decoded = decodeURIComponent(url);
          const work =
            decoded.match(/filter=cites:(W\d+)/)?.[1] ?? "DOI lookup";
          requests.push({
            work,
            credential: (options?.headers as Record<string, string>)
              .Authorization,
          });
          if (requests.length === 1) {
            await release.promise;
            throw new OpenAlexRequestError("not-found", 404);
          }
          // Supply a real replacement identity if the faulty path looks up
          // the DOI. The trace, rather than a rejected fixture call, catches it.
          if (work === "DOI lookup")
            return {
              response: { id: "https://openalex.org/W9009", cited_by_count: 1 },
            } as XMLHttpRequest;
          await until(
            () =>
              checkSettled(state(), (summary) => {
                atRetry = summary?.coverage;
                return true;
              }),
            "coverage before the repeated citing request is readable",
          );
          return {
            response: {
              meta: { count: 1, next_cursor: null },
              results: [citingWork("W1")],
            },
          } as XMLHttpRequest;
        }) as typeof request;
        const alerts = observeCommandAlerts();
        let direct: Awaited<ReturnType<typeof openCheckNow>> | undefined;
        try {
          if (entry === "scheduled pass") {
            scheduler.startAutomaticCitationChecks();
            fireNext(clock + 15000);
          } else {
            direct = await openCheckNow();
            direct.click();
          }
          await until(
            () => requests.length === 1,
            "the old credential starts with the cached identity",
          );
          assert.deepEqual(requests[0], {
            work: "W9001",
            credential: "Bearer obsolete-fixture",
          });
          await setOpenAlexApiKey("replacement-fixture", credentials);
          release.resolve();
          await until(
            () => requests.length > 1,
            "the original run retries with the current credential",
          );
          const expected = [
            { work: "W9001", credential: "Bearer obsolete-fixture" },
            { work: "W9001", credential: "Bearer replacement-fixture" },
          ];
          assert.deepEqual(
            requests,
            expected,
            "an obsolete citing-list 404 retries the cached identity without another DOI lookup",
          );
          let after: PaperSummary | undefined;
          await until(
            () =>
              checkSettled(state(), (summary) => {
                after = summary;
                return (
                  Boolean(summary?.lastCheck) &&
                  JSON.stringify(summary?.lastCheck) !==
                    JSON.stringify(before?.lastCheck)
                );
              }),
            "the replacement check commits its history",
          );
          assert.deepEqual(
            atRetry,
            before!.coverage,
            "the obsolete 404 leaves the cached coverage untouched before the retry",
          );
          assert.isTrue(
            coveragePublications.every(
              (coverage) =>
                coverage?.status === "supported" &&
                coverage.seedOpenAlexId === "W9001",
            ),
            "no unavailable or replacement coverage is published for the obsolete 404",
          );
          assert.deepInclude(after!.coverage!, {
            status: "supported",
            seedOpenAlexId: "W9001",
          });
          assert.deepEqual(requests, expected);
          assert.isEmpty(alerts.messages);
        } finally {
          release.resolve();
          await scheduler.stopAutomaticCitationChecks();
          unsubscribe();
          alerts.dispose();
          direct?.win.close();
          Zotero.HTTP.request = request;
          clearOpenAlexCredentialCache();
          clearOpenAlexRequestAdmission();
        }
      });
    }

    for (const entry of [
      "automatic pass",
      "manual mode",
      "two clicks",
    ] as const) {
      it(`case 10 Check Now behind a running pass retains its direct outcome: ${entry}`, async function () {
        const { f } = await targets();
        if (entry === "manual mode")
          library.prefs.set(pref("checkMode"), "manual");
        restore = await fakeCitingService(f, () => [
          citingWork("W1"),
          citingWork("W2"),
        ]);
        const request = Zotero.HTTP.request;
        const entered = deferred();
        const release = deferred();
        const failure = new OpenAlexRequestError("authentication", 401);
        let requests = 0;
        Zotero.HTTP.request = (async (...args: Parameters<typeof request>) => {
          if (++requests === 1) {
            entered.resolve();
            await release.promise;
            return request(...args);
          }
          throw failure;
        }) as typeof request;
        const { win, button, click } = await openCheckNow();
        const alerts = observeCommandAlerts();
        const active = scheduler.runAutomaticCitationCheck(true, [idA]);
        try {
          await Promise.race([
            entered.promise,
            active.then(() => assert.fail("the active pass starts A")),
          ]);
          recordPause({ kind: "rate-limit", until: pauseTime });
          const clicks = entry === "two clicks" ? 2 : 1;
          for (let i = 0; i < clicks; i++) {
            click();
            await until(
              () => !button.disabled,
              "a waiting click returns control",
            );
          }
          assert.equal(
            requests,
            1,
            "user requests queue behind the active check",
          );
          release.resolve();
          await active;
          await until(
            () =>
              alerts.messages.filter(
                (message) =>
                  message.includes(failure.message) ||
                  message.includes(openAlexErrorMessage(failure)),
              ).length === clicks,
            "every caller receives the queued direct failure while the automatic pause is active",
          );
          assert.isAtLeast(requests, 2);
          assert.isAtMost(
            requests,
            1 + clicks,
            "waiting clicks may share their run",
          );
        } finally {
          release.resolve();
          await Promise.allSettled([active]);
          alerts.dispose();
          win.close();
          Zotero.HTTP.request = request;
        }
      });
    }

    it("preferences Check Now reports a failure, sets a pause and bypasses it only for its own click", async function () {
      const { f, runtime } = await targets();
      const requests: string[] = [];
      const error = new OpenAlexRequestError("rate-limit", 429, 5 * 60000);
      let fail = true;
      restore = await fakeCitingService(f, (seed) => {
        requests.push(seed);
        if (fail) throw error;
        return [citingWork("W1"), citingWork("W2"), citingWork("W3")];
      });
      // Use a real chrome window as the preferences fixture. The native
      // prompt service requires a genuine window as its parent.
      const url = `chrome://${config.addonRef}/content/citationCenter.xhtml`;
      const window = Zotero.getMainWindow().openDialog(
        url,
        "",
        "chrome,dialog=no,width=400,height=200",
      ) as Window;
      try {
        await until(
          () =>
            window.document.documentURI === url &&
            window.document.readyState === "complete",
          "native preferences fixture loads",
        );
        const doc = window.document;
        const button = doc.createElementNS(
          "http://www.w3.org/1999/xhtml",
          "button",
        ) as HTMLButtonElement;
        button.id = "citationtracker-run-now";
        doc.getElementById("citation-center-host")!.append(button);
        const alerts: string[] = [];
        // windowUiActionErrorReporter opens a native commonDialog. Observe
        // the user-visible body on load and accept the alert so the real
        // synchronous Services.prompt.alert call can return.
        const observer = {
          observe(subject: unknown, topic: string) {
            if (topic !== "domwindowopened") return;
            const prompt = subject as Window;
            prompt.addEventListener(
              "load",
              () => {
                if (
                  prompt.document.documentURI !==
                  "chrome://global/content/commonDialog.xhtml"
                )
                  return;
                const dialog = prompt.document.getElementById("commonDialog");
                if (dialog?.getAttribute("windowtype") !== "prompt:alert")
                  return;
                alerts.push(
                  prompt.document.getElementById("infoBody")?.textContent ?? "",
                );
                (dialog as Element & { acceptDialog(): void }).acceptDialog();
              },
              { once: true },
            );
          },
        };
        Services.ww.registerNotification(observer);
        try {
          registerPrefsScripts(window);
          const click = () => {
            const event = doc.createEvent("Event");
            event.initEvent("command", true, true);
            button.dispatchEvent(event);
          };
          const last = (path: string) =>
            settledValue(runtime.projection.summary(path))?.lastCheck?.at;
          const beforeA = last(PAPER_A);
          const beforeB = last(PAPER_B);
          click();
          await until(
            () => requests.length > 0 && !button.disabled,
            "actual preference command completes with failure",
          );
          assert.lengthOf(requests, 1, "check-wide failure stops the pass");
          await until(() => {
            const actualReport = [...alerts, ...progressLines].join("\n");
            return (
              actualReport.includes(error.message) ||
              actualReport.includes(openAlexErrorMessage(error))
            );
          }, "preferences reports the actual failed check through its prompt or completion notification");
          assert.deepEqual(
            [...timers.values()].map((timer) => timer.at),
            [pauseTime],
            "preferences failure arms the pause deadline",
          );
          assert.equal(
            last(PAPER_A),
            beforeA,
            "failed check did not complete A",
          );
          assert.equal(last(PAPER_B), beforeB, "untouched B did not complete");
          const pausedCount = requests.length;
          clearOpenAlexRequestAdmission();
          // A second manual click bypasses the pause, but fails again. Work
          // remains eligible for the timer, independently of that manual click.
          click();
          await until(
            () => requests.length > pausedCount && !button.disabled,
            "second actual preference click bypasses the pause",
          );
          assert.lengthOf(
            requests,
            pausedCount + 1,
            "manual click stops at failure",
          );
          const interrupted = requests[0];
          const path = interrupted === "W9001" ? PAPER_A : PAPER_B;
          const previousCheck = last(path);
          const count = requests.length;
          clearOpenAlexRequestAdmission();
          fail = false;
          await scheduler.runAutomaticCitationCheck(true, [idB]);
          assert.lengthOf(requests, count, "automatic gate is still paused");
          f.files.time = pauseTime;
          fireNext(pauseTime);
          await until(
            () => requests.slice(count).includes(interrupted),
            "scheduled wake retries the interrupted preferences target",
          );
          await until(
            () =>
              checkSettled(
                runtime.projection.summary(path),
                (summary) =>
                  Date.parse(summary?.lastCheck?.at ?? "") >
                  Date.parse(previousCheck ?? ""),
              ),
            "scheduled recovery completes the interrupted preferences target",
          );
        } finally {
          Services.ww.unregisterNotification(observer);
        }
      } finally {
        window.close();
      }
    });

    it("a pause established during pagination prevents the following request", async function () {
      const { f, runtime } = await targets();
      restore = await fakeCitingService(f, () => []);
      const requests: string[] = [];
      const before = settledValue(runtime.projection.summary(PAPER_A))
        ?.lastCheck?.at;
      Zotero.HTTP.request = (async (_method, url) => {
        const decoded = decodeURIComponent(url);
        requests.push(decoded);
        const target = decoded.includes("cites:W9001");
        const second = decoded.includes("cursor=second");
        if (target && !second) {
          if (requests.length === 1)
            recordPause({ kind: "rate-limit", until: pauseTime });
          return {
            response: {
              results: [citingWork("W1")],
              meta: { count: 2, next_cursor: "second" },
            },
          } as XMLHttpRequest;
        }
        return {
          response: {
            results: [citingWork(target ? "W3" : "W2")],
            meta: { count: target ? 2 : 1, next_cursor: null },
          },
        } as XMLHttpRequest;
      }) as typeof Zotero.HTTP.request;
      await scheduler.runAutomaticCitationCheck(false, [idA]);
      assert.lengthOf(requests, 1, "each page passes automatic admission");
      assert.include(requests[0], "cites:W9001", "interrupted target is A");
      assert.equal(
        settledValue(runtime.projection.summary(PAPER_A))?.lastCheck?.at,
        before,
        "interrupted pagination has not completed the target",
      );
      assert.deepEqual(
        [...timers.values()].map((timer) => timer.at),
        [pauseTime],
        "pagination pause schedules recovery",
      );
      f.files.time = pauseTime;
      fireNext(pauseTime);
      await until(
        () =>
          requests
            .slice(1)
            .some(
              (url) =>
                url.includes("cites:W9001") && url.includes("cursor=second"),
            ),
        "scheduled recovery reaches the interrupted target's second page",
      );
      await until(
        () =>
          checkSettled(
            runtime.projection.summary(PAPER_A),
            (summary) =>
              Date.parse(summary?.lastCheck?.at ?? "") >
              Date.parse(before ?? ""),
          ),
        "interrupted target completes after the deadline",
      );
      assert.isTrue(
        settledValue(await runtime.citations(PAPER_A)).some(
          (card) => card.work === "W3",
        ),
        "second page relationship committed for the interrupted target",
      );
    });

    it("an already queued callback cannot send a second request when the first discovers a pause", async function () {
      const { f } = await targets();
      const requests: string[] = [];
      restore = await fakeCitingService(f, (seed) => {
        requests.push(seed);
        return [citingWork("W1")];
      });
      const request = Zotero.HTTP.request;
      const entered = deferred();
      let arrived = false;
      void entered.promise.then(() => {
        arrived = true;
      });
      const release = deferred();
      Zotero.HTTP.request = (async (...args: Parameters<typeof request>) => {
        if (decodeURIComponent(args[1]).includes("cites:W9001")) {
          requests.push("W9001");
          entered.resolve();
          await release.promise;
          throw new OpenAlexRequestError("rate-limit", 429, 5 * 60000);
        }
        return request(...args);
      }) as typeof request;
      const first = scheduler.runAutomaticCitationCheck(false, [idA]);
      try {
        await until(() => arrived, "first request reached deferred response");
        await scheduler.runAutomaticCitationCheck(true, [idB]);
        release.resolve();
        await first;
        assert.deepEqual(requests, ["W9001"], 'requests must match ["W9001"]');
        assert.isTrue(
          [...timers.values()].every((timer) => timer.at === pauseTime),
          "[...timers.values()].every((timer) => timer.at === pauseTime) must be true",
        );
      } finally {
        release.resolve();
        await first.catch(() => undefined);
      }
    });
  });
});
