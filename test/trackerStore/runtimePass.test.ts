import { assert } from "chai";
import { config } from "../../package.json";
import {
  runAutomaticCitationCheck,
  stopAutomaticCitationChecks,
} from "../../src/modules/automaticCheck";
import { invalidateEffectiveMonitoringIndex } from "../../src/modules/effectiveMonitoring";
import {
  initializeOpenAlexCredential,
  clearOpenAlexCredentialCache,
} from "../../src/modules/openAlexCredentialStore";
import { clearOpenAlexRequestAdmission } from "../../src/modules/openalex";
import { stopTrackerRuntime } from "../../src/modules/trackerStore/runtime";
import { oldState, day, supported } from "../legacyImportFixtures";
import { PAPER_A, PAPER_B } from "../trackerStoreFixtures";
import { oldestCheckFirst, randomOrder } from "./checkOrder";
import {
  a,
  b,
  assertFresh,
  citingWork,
  cleanupRuntime,
  deferred,
  fakeLibrary,
  fixture,
  running,
  settledValue,
} from "./fixtures";

describe("store-backed automatic pass", function () {
  // It only ends a case that hangs. Each opens stores and flushes them to the disk:
  // 1 s alone, 10 s were measured beside other tests.
  this.timeout(120_000);

  beforeEach(oldestCheckFirst);

  afterEach(randomOrder);

  it("F6 reads the interval once for due selection and applies a changed interval on the next pass", async function () {
    const library = fakeLibrary();
    const originalGet = Zotero.Prefs.get;
    const originalRequest = Zotero.HTTP.request;
    const originalJoin = PathUtils.join;
    const now = Date.now();
    const hoursAgo = (hours: number) =>
      new Date(now - hours * 60 * 60 * 1000).toISOString();
    const papers = [
      { item: a, seed: "W9001", lastCheck: hoursAgo(30) },
      { item: b, seed: "W9002", lastCheck: hoursAgo(12) },
    ];
    const f = await fixture(
      oldState({
        papers: papers.map(({ item }) => ({
          libraryID: item.libraryID,
          key: item.key,
          addedAt: hoursAgo(72),
        })),
        histories: papers.map(({ item, seed, lastCheck }) => ({
          libraryID: item.libraryID,
          key: item.key,
          seed,
          start: hoursAgo(72),
          check: lastCheck,
          read: ["W1"],
          unread: ["W2"],
        })),
        coverage: papers.map(({ item, seed, lastCheck }) => ({
          libraryID: item.libraryID,
          key: item.key,
          ...supported(item.doi, seed, lastCheck),
        })),
      }),
    );
    f.files.time = now;
    const pref = (key: string) => config.prefsPrefix + "." + key;
    const mode = pref("checkMode");
    const interval = pref("autoCheckIntervalHours");
    library.prefs.set(interval, 24);
    let reads = 0;
    const requested: string[] = [];
    PathUtils.join = ((...parts: string[]) =>
      parts[1] === "citation-tracker" && parts[2] === "openalex-results-v1"
        ? originalJoin(f.files.root, "display-cache")
        : originalJoin(...parts)) as typeof originalJoin;
    try {
      await initializeOpenAlexCredential(
        {
          load: async () => "local-test-key",
          save: async () => undefined,
          remove: async () => undefined,
        },
        "",
      );
      clearOpenAlexRequestAdmission();
      await running(f);
      invalidateEffectiveMonitoringIndex();
      Zotero.Prefs.get = ((...args: Parameters<typeof originalGet>) => {
        const value = originalGet(...args);
        if (args[0] === interval && ++reads === 1)
          library.prefs.set(interval, 1);
        return value;
      }) as typeof originalGet;
      Zotero.HTTP.request = (async (_method, url) => {
        const seed = decodeURIComponent(url).match(
          /filter=cites:(W900[12])/,
        )?.[1];
        if (!seed) throw new Error("Unexpected synthetic pass request");
        requested.push(seed);
        // Disarm the later periodic wake calculation. This test counts reads
        // for due selection in the active pass, which has already admitted its targets.
        library.prefs.set(mode, "manual");
        return {
          response: {
            meta: { count: 2, next_cursor: null },
            results: ["W1", "W2"].map((id) => citingWork(id)),
          },
        } as XMLHttpRequest;
      }) as typeof originalRequest;
      const run = async () => {
        library.prefs.set(mode, "automatic");
        reads = 0;
        requested.length = 0;
        const result = await runAutomaticCitationCheck();
        return { reads, requested: [...requested], checked: result?.checked };
      };
      const first = await run();
      const next = await run();
      assert.deepEqual(
        [first, next],
        [
          { reads: 1, requested: ["W9001"], checked: 1 },
          { reads: 1, requested: ["W9002"], checked: 1 },
        ],
      );
    } finally {
      Zotero.Prefs.get = originalGet;
      Zotero.HTTP.request = originalRequest;
      PathUtils.join = originalJoin;
      clearOpenAlexCredentialCache();
      clearOpenAlexRequestAdmission();
      try {
        await cleanupRuntime();
      } finally {
        library.restore();
      }
    }
  });

  for (const interruption of ["request", "fetched"] as const) {
    it(
      "after quit it skips the acknowledged paper and repeats the " +
        interruption +
        " result",
      async function () {
        const library = fakeLibrary();
        const originalRequest = Zotero.HTTP.request;
        const originalJoin = PathUtils.join;
        const f = await fixture(
          oldState({
            papers: [a, b].map((item) => ({
              libraryID: item.libraryID,
              key: item.key,
              addedAt: day(1),
            })),
            histories: [
              {
                libraryID: 1,
                key: a.key,
                seed: "W9001",
                start: day(1),
                check: day(2),
                read: ["W1"],
                unread: ["W2"],
              },
              {
                libraryID: 1,
                key: b.key,
                seed: "W9002",
                start: day(1),
                check: day(3),
                read: ["W1"],
                unread: ["W2"],
              },
            ],
            coverage: [
              {
                libraryID: 1,
                key: a.key,
                ...supported(a.doi, "W9001", day(2)),
              },
              {
                libraryID: 1,
                key: b.key,
                ...supported(b.doi, "W9002", day(3)),
              },
            ],
          }),
        );
        f.files.time = Date.now();
        // Optional rendering cache is confined to the same disposable root.
        PathUtils.join = ((...parts: string[]) =>
          parts[1] === "citation-tracker" && parts[2] === "openalex-results-v1"
            ? originalJoin(f.files.root, "display-cache")
            : originalJoin(...parts)) as typeof originalJoin;
        const pref = (name: string, value: string | number) =>
          library.prefs.set(config.prefsPrefix + "." + name, value);
        pref("checkMode", "automatic");
        pref("autoCheckIntervalHours", 48);
        // Deliberately recent global cursor. It must not decide due work.
        pref("autoCheckLastRun", new Date().toISOString());
        const entered = deferred();
        const releaseRecord = deferred();
        const cancelled = deferred();
        let firstPass = true;
        const requested: string[] = [];
        let active: Promise<unknown> | undefined;
        Zotero.HTTP.request = (async (_method, url, options) => {
          const match = decodeURIComponent(url).match(
            /filter=cites:(W900[12])/,
          );
          if (!match) throw new Error("Unexpected request in pass: " + url);
          requested.push(match[1]);
          if (firstPass && interruption === "request" && match[1] === "W9002") {
            // The platform's network cancellation cannot be reproduced with no
            // network or Zotero run here. Stand in for the native canceller while
            // exercising the real OpenAlex cancellation and scheduler handlers.
            options?.cancellerReceiver?.(() => {
              cancelled.resolve();
              releaseRecord.resolve();
            });
            entered.resolve();
            await releaseRecord.promise;
          }
          // No recorded response for this monitoring call exists in test/ or
          // artifacts/. The tiny success response stands in for unavailable
          // network output; the real pagination and check caller consume it.
          return {
            response: {
              meta: { count: 2, next_cursor: null },
              results: ["W1", "W2"].map((id) => ({
                id,
                title: null,
                publication_date: null,
                doi: null,
                primary_location: null,
                best_oa_location: null,
              })),
            },
          } as XMLHttpRequest;
        }) as typeof originalRequest;
        try {
          await initializeOpenAlexCredential(
            {
              load: async () => "local-test-key",
              save: async () => undefined,
              remove: async () => undefined,
            },
            "",
          );
          clearOpenAlexRequestAdmission();
          const runtime = await running(f);
          invalidateEffectiveMonitoringIndex();
          const record = runtime.recordCheck.bind(runtime);
          runtime.recordCheck = async (check, step) => {
            if (
              firstPass &&
              interruption === "fetched" &&
              check.paper === PAPER_B
            ) {
              // The real caller has obtained and mapped the successful response.
              // Hold this result outside the store write while shutdown starts.
              assert.deepEqual(check.works.map((work) => work.id).sort(), [
                "W1",
                "W2",
              ]);
              assert.isTrue(check.complete);
              entered.resolve();
              await releaseRecord.promise;
            }
            return record(check, step);
          };
          active = runAutomaticCitationCheck();
          await Promise.race([
            entered.promise,
            active.then(() => {
              throw new Error("Pass ended before second paper was fetched");
            }),
          ]);
          assert.deepEqual(requested, ["W9001", "W9002"]);
          assert.notEqual(
            settledValue(runtime.projection.summary(PAPER_A))?.lastCheck?.at,
            day(2),
          );
          assert.equal(
            settledValue(runtime.projection.summary(PAPER_B))?.lastCheck?.at,
            day(3),
          );
          const stopping = stopTrackerRuntime();
          if (interruption === "request") {
            await Promise.race([
              cancelled.promise,
              stopping.then(() => {
                throw new Error("Shutdown did not cancel the active request");
              }),
            ]);
          } else {
            // The successful response has reached recordCheck, but the wrapper
            // has not admitted a store mutation. Quit must stop new admission
            // before waiting for this pass.
            releaseRecord.resolve();
          }
          await stopping;
          await active;
          firstPass = false;
          const reopened = await running(f);
          invalidateEffectiveMonitoringIndex();
          assert.equal(
            settledValue(reopened.projection.summary(PAPER_B))?.lastCheck?.at,
            day(3),
          );
          await runAutomaticCitationCheck();
          assert.deepEqual(requested, ["W9001", "W9002", "W9002"]);
          assert.notEqual(
            settledValue(reopened.projection.summary(PAPER_B))?.lastCheck?.at,
            day(3),
          );
          assert.equal(
            settledValue(reopened.projection.summary(PAPER_A))?.unreadCount,
            1,
          );
          assert.equal(
            settledValue(reopened.projection.summary(PAPER_B))?.unreadCount,
            1,
          );
          await assertFresh(f, reopened);
        } finally {
          releaseRecord.resolve();
          try {
            await stopAutomaticCitationChecks();
            await active?.catch(() => undefined);
            await cleanupRuntime();
          } finally {
            clearOpenAlexCredentialCache();
            clearOpenAlexRequestAdmission();
            Zotero.HTTP.request = originalRequest;
            PathUtils.join = originalJoin;
            library.restore();
          }
        }
      },
    );
  }
});
